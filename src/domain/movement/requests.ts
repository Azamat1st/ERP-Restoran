// Заявки точек (§10, истории 61, 62, 64): маршрутизация по «откуда отпускается», статусы строк, отмена, «Закрыть остаток».
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { documentLines, documents, locations, products, purchaseTasks, requestLines, requests, users } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import { localDateIn } from '@/domain/platform/businessDay';
import { can } from '@/domain/identity/permissions';
import { isBlindFor } from '@/domain/ledger/access';
import { catchFailure } from '@/domain/ledger/failure';
import { cancelTasksForRequestLines, createTasks } from '@/domain/purchasing/tasks';
import { taskCoveredQty } from '@/domain/purchasing/types';
import { err, ok, recordEntityEvent, nextNumber, validationError, withTx, type Tx } from '@/domain/platform';
import { recountWindowFor } from '@/domain/receiving/window';
import type { Ctx, Id, RequestStatus, Result, TaskStatus } from '@/domain/platform/types';
import { explanationsByKey } from '@/domain/alerts';
import { requestOverdueKey } from './overdueKey';
import { baseQty, EPS, invalid, loadLocations, loadProducts, optionalText, reasonSchema, round3, uuid } from './common';
import { REASON_MIN, REQUEST_LINES_MAX, type CreateRequestInput, type CreateRequestResult, type RequestLineState, type RequestSource,
  type RequestView } from './types';

const createSchema = z.object({ idempotencyKey: uuid, urgent: z.boolean(), urgentReason: optionalText, note: optionalText,
  neededBy: z.iso.date('errors.field.invalid').nullish(),
  lines: z.array(z.object({ productId: uuid, qty: z.number().finite().positive('errors.field.invalid'), unit: z.string().max(60).nullish() }))
    .min(1, 'movement.err.noLines').max(REQUEST_LINES_MAX) });

async function routesOf(tx: Tx, requestId: Id): Promise<CreateRequestResult['routes']> {
  const rows = await tx.select({ id: requestLines.sourceLocationId, name: locations.name, n: sql<number>`count(*)::int` }).from(requestLines)
    .leftJoin(locations, eq(locations.id, requestLines.sourceLocationId)).where(eq(requestLines.requestId, requestId))
    .groupBy(requestLines.sourceLocationId, locations.name).orderBy(locations.name);
  return rows.map((r) => ({ source: r.id ? { kind: 'location' as const, id: r.id, name: r.name ?? '' } : { kind: 'purchaser' as const }, lineCount: r.n }));
}

async function replayRequest(tx: Tx, ctx: Ctx, key: string): Promise<Result<CreateRequestResult> | null> {
  const [found] = await tx.select().from(requests).where(eq(requests.idempotencyKey, key));
  if (!found) return null;
  if (found.authorUserId !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  return { ok: true, data: { requestId: found.id, number: found.number, routes: await routesOf(tx, found.id) }, replayed: true };
}

/** Заявка на свою точку: строка уходит источнику товара; нет источника или он — сама точка → задача закупщику с «куда» = точка. */
export async function createRequest(ctx: Ctx, input: CreateRequestInput): Promise<Result<CreateRequestResult>> {
  const loc = ctx.actingLocationId;
  if (!loc || !can(ctx.actor, 'request.create', { locationId: loc })) return err('FORBIDDEN');
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const d = parsed.data;
  const urgentReason = d.urgent ? d.urgentReason : null;
  if (d.urgent && (!urgentReason || urgentReason.length < REASON_MIN)) return invalid({ urgentReason: 'movement.err.urgentReason' });
  const neededBy = d.neededBy ?? null;
  const today = localDateIn(ctx.now, (await getSettings()).timezone);
  return catchFailure(() => withTx(async (tx) => {
    // Повтор того же ключа — до проверки даты: дата могла пройти после первой отправки, ответ всё равно прежний.
    const replayed = await replayRequest(tx, ctx, d.idempotencyKey);
    if (replayed) return replayed;
    if (neededBy && neededBy < today) return invalid({ neededBy: 'movement.err.neededByPast' });
    const prods = await loadProducts(tx, d.lines.map((l) => l.productId));
    const locs = await loadLocations(tx, [loc, ...[...prods.values()].map((p) => p.supplyLocationId ?? '')]);
    if (!locs.get(loc)?.isActive) return err('FORBIDDEN');
    const fields: Record<string, string> = {};
    const lines = d.lines.map((l, i) => {
      const p = prods.get(l.productId);
      if (!p?.isActive) { fields[`lines.${i}.productId`] = 'errors.field.invalid'; return null; }
      const q = baseQty(p, l);
      if (!q.ok) { fields[`lines.${i}.qty`] = q.key; return null; }
      const src = p.supplyLocationId ? locs.get(p.supplyLocationId) : undefined;
      const sourceId = src && src.isActive && src.canBeSource && src.id !== loc ? src.id : null;
      return { productId: p.id, qty: q.qty, sourceId };
    });
    if (Object.keys(fields).length > 0) return invalid(fields);
    const valid = lines.filter((l): l is NonNullable<typeof l> => l !== null);
    const number = await nextNumber(tx, 'request');
    const [req] = await tx.insert(requests).values({ number, locationId: loc, authorUserId: ctx.actor.userId, status: 'submitted', urgent: d.urgent,
      urgentReason, note: d.note, neededBy, createdAt: ctx.now, idempotencyKey: d.idempotencyKey }).onConflictDoNothing({ target: requests.idempotencyKey })
      .returning({ id: requests.id });
    if (!req) return (await replayRequest(tx, ctx, d.idempotencyKey))!;
    const ids = await tx.insert(requestLines).values(valid.map((l) => ({ requestId: req.id, productId: l.productId, qty: l.qty,
      sourceLocationId: l.sourceId }))).returning({ id: requestLines.id });
    const toPurchaser = valid.map((l, i) => ({ l, id: ids[i].id })).filter((x) => x.l.sourceId === null);
    const taskIds = await createTasks(tx, ctx, toPurchaser.map((x) => ({ productId: x.l.productId, qty: x.l.qty, toLocationId: loc, origin: 'request' as const,
      requestLineId: x.id, urgent: d.urgent, urgentReason })));
    for (const [i, x] of toPurchaser.entries()) await tx.update(requestLines).set({ taskId: taskIds[i] }).where(eq(requestLines.id, x.id));
    await recordEntityEvent(tx, ctx, { entity: 'request', entityId: req.id, kind: 'created', toStatus: 'submitted',
      data: { performedByAdmin: ctx.actor.role === 'admin' } });
    return ok({ requestId: req.id, number, routes: await routesOf(tx, req.id) });
  }));
}

/** Отгрузка по строке заявки — ровно то, что нужно ledger.isBlindFor. */
type TransferRef = Pick<typeof documents.$inferSelect, 'id' | 'type' | 'status' | 'toLocationId' | 'locationId' | 'authorUserId'>;
/** closed — источник закрыл свой остаток по строке («Закрыть остаток» источником, история 64; событие заявки `lines_closed`). */
type LineFacts = { id: Id; productId: Id; productName: string; unit: RequestView['lines'][number]['unit']; qty: number; shipped: number;
  sourceId: Id | null; sourceName: string | null; task: { status: TaskStatus; purchasedQty: number; shortQty: number; waivedQty: number } | null; inTransit: boolean; shipments: number;
  closed: boolean; transfers: TransferRef[] };
export type RequestFacts = { row: typeof requests.$inferSelect; locationName: string; authorName: string; lines: LineFacts[] };

const ENDED: RequestStatus[] = ['closed', 'cancelled'];
/** Строка закупщика: «куплено» — задача выполнена без «Не докупать»; закрытая «Не докупать» завершает строку как «закрыта» (R30). */
const lineWaived = (f: LineFacts) => !f.sourceId && f.task?.status === 'done' && f.task.waivedQty > EPS;
const lineDone = (f: LineFacts) => (f.sourceId ? f.shipped >= f.qty - EPS : f.task?.status === 'done' && !lineWaived(f));
const lineFinished = (f: LineFacts) => f.closed || lineDone(f) || lineWaived(f);
const lineStarted = (f: LineFacts) => (f.sourceId ? f.shipped > EPS || f.shipments > 0 : f.task?.status === 'done' || (f.task?.purchasedQty ?? 0) > 0);

/** Статус заявки из строк (закупка закрывает задачу вне movement, поэтому статус выводится при чтении и сохраняется при записи). */
export function effectiveStatus(f: RequestFacts): RequestStatus {
  if (ENDED.includes(f.row.status)) return f.row.status;
  if (f.lines.every(lineFinished)) return f.lines.every(lineDone) ? 'done' : 'closed';
  return f.lines.some(lineStarted) ? 'in_progress' : 'submitted';
}

function lineState(f: LineFacts, status: RequestStatus): RequestLineState {
  const ended = ENDED.includes(status);
  if (!f.sourceId) {
    if (lineWaived(f)) return 'closed';
    if (f.task?.status === 'done') return 'purchased';
    return !f.task || f.task.status === 'cancelled' || ended ? 'closed' : 'at_purchaser';
  }
  if (f.inTransit) return 'in_transit';
  if (f.shipped >= f.qty - EPS) return 'received';
  if (ended || f.closed) return 'closed';
  return f.shipped > EPS ? 'picking' : 'waiting';
}

/** Заявка со строками, задачами и отгрузками (текущие версии, без отменённых). forUpdate — блокировка строки заявки. */
export async function readRequest(tx: Tx, requestId: Id, forUpdate = false): Promise<RequestFacts | null> {
  const base = tx.select().from(requests).where(eq(requests.id, requestId));
  const [row] = forUpdate ? await base.for('update') : await base;
  if (!row) return null;
  const [meta] = await tx.select({ loc: locations.name, author: users.fullName }).from(requests)
    .innerJoin(locations, eq(locations.id, requests.locationId)).innerJoin(users, eq(users.id, requests.authorUserId)).where(eq(requests.id, requestId));
  const src = alias(locations, 'src');
  const lines = await tx.select({ id: requestLines.id, productId: requestLines.productId, productName: products.name, unit: products.baseUnit,
    qty: requestLines.qty, shipped: requestLines.shippedQty, sourceId: requestLines.sourceLocationId, sourceName: src.name, taskId: requestLines.taskId })
    .from(requestLines).innerJoin(products, eq(products.id, requestLines.productId)).leftJoin(src, eq(src.id, requestLines.sourceLocationId))
    .where(eq(requestLines.requestId, requestId)).orderBy(products.name, requestLines.id);
  const taskIds = lines.map((l) => l.taskId).filter((t): t is string => Boolean(t));
  const tasks = taskIds.length ? await tx.select({ id: purchaseTasks.id, status: purchaseTasks.status, purchasedQty: purchaseTasks.purchasedQty, shortQty: purchaseTasks.shortQty, waivedQty: purchaseTasks.waivedQty })
    .from(purchaseTasks).where(inArray(purchaseTasks.id, taskIds)) : [];
  const shipments = await tx.select({ lineId: documentLines.requestLineId, id: documents.id, type: documents.type, status: documents.status,
    toLocationId: documents.toLocationId, locationId: documents.locationId, authorUserId: documents.authorUserId }).from(documentLines)
    .innerJoin(documents, and(eq(documents.id, documentLines.documentId), eq(documentLines.revision, documents.currentRevision)))
    .where(and(eq(documents.requestId, requestId), eq(documents.type, 'transfer'), ne(documents.status, 'cancelled')));
  const closed = new Set(await closedLineIds(tx, requestId));
  return { row, locationName: meta.loc, authorName: meta.author, lines: lines.map((l) => {
    const t = tasks.find((x) => x.id === l.taskId);
    const mine = shipments.filter((s) => s.lineId === l.id);
    return { id: l.id, productId: l.productId, productName: l.productName, unit: l.unit, qty: Number(l.qty), shipped: round3(Number(l.shipped)),
      sourceId: l.sourceId, sourceName: l.sourceName, task: t ? { status: t.status, purchasedQty: Number(t.purchasedQty), shortQty: Number(t.shortQty), waivedQty: Number(t.waivedQty) } : null,
      inTransit: mine.some((s) => s.status === 'in_transit'), shipments: mine.length, closed: closed.has(l.id),
      transfers: mine.map((d) => ({ id: d.id, type: d.type, status: d.status, toLocationId: d.toLocationId, locationId: d.locationId,
        authorUserId: d.authorUserId })) };
  }) };
}

/** Строки, закрытые источником: события заявки `lines_closed` (только вставка — колонки у строки нет). */
async function closedLineIds(tx: Tx, requestId: Id): Promise<Id[]> {
  const rows = await tx.execute(sql`SELECT jsonb_array_elements_text(data->'lineIds') AS id FROM entity_events
    WHERE entity = 'request' AND entity_id = ${requestId} AND kind = 'lines_closed'`);
  return (rows.rows as { id: string }[]).map((r) => r.id);
}

/**
 * Строки, чьё «отгружено» не отдаётся смотрящему: хоть одна отгрузка по строке для него слепая — до приёмки и пока открыто окно пересчёта
 * (§4, §9 D06). Правило одно — ledger.isBlindFor с окном receiving.recountWindowFor; источник, автор отгрузки и админ видят всё.
 */
async function blindLineIds(tx: Tx, ctx: Ctx, f: RequestFacts): Promise<Set<Id>> {
  const blind = new Map<Id, boolean>();
  for (const doc of f.lines.flatMap((l) => l.transfers)) {
    if (!blind.has(doc.id)) blind.set(doc.id, isBlindFor(ctx.actor, doc, await recountWindowFor(tx, doc, ctx.now)));
  }
  return new Set(f.lines.filter((l) => l.transfers.some((d) => blind.get(d.id))).map((l) => l.id));
}

export type RequestStatusSnapshot = { status: RequestStatus; totalLines: number; doneLines: number;
  lines: Record<Id, { state: RequestLineState; doneQty: number }> };

/**
 * Статус заявки и её строк по тому же правилу, что getRequest, — для отчётов (requests, my_requests): одно правило на всех.
 * doneQty — отгружено (строка источника) или куплено (строка закупщика); doneLines — строки, отгруженные или купленные целиком.
 */
export async function requestStatuses(tx: Tx, requestIds: Id[]): Promise<Map<Id, RequestStatusSnapshot>> {
  const out = new Map<Id, RequestStatusSnapshot>();
  for (const id of new Set(requestIds)) {
    const f = await readRequest(tx, id);
    if (!f) continue;
    const status = effectiveStatus(f);
    out.set(id, { status, totalLines: f.lines.length, doneLines: f.lines.filter(lineDone).length,
      lines: Object.fromEntries(f.lines.map((l) => [l.id, { state: lineState(l, status), doneQty: l.sourceId ? l.shipped : taskCoveredQty({ purchasedQty: l.task?.purchasedQty ?? 0, shortQty: l.task?.shortQty }) }])) });
  }
  return out;
}

/** Сохранить выведенный статус, если он поменялся (событие заявки); reason — причина, если остаток закрыт целиком. */
export async function syncRequestStatus(tx: Tx, ctx: Ctx, requestId: Id, reason: string | null = null): Promise<void> {
  const f = await readRequest(tx, requestId);
  if (!f) return;
  const next = effectiveStatus(f);
  if (next === f.row.status) return;
  await tx.update(requests).set(next === 'closed' ? { status: next, closedReason: reason } : { status: next }).where(eq(requests.id, requestId));
  await recordEntityEvent(tx, ctx, { entity: 'request', entityId: requestId, kind: 'status_changed', fromStatus: f.row.status, toStatus: next, reason });
}

const isOwnPoint = (ctx: Ctx, f: RequestFacts) => Boolean(ctx.actingLocationId) && ctx.actingLocationId === f.row.locationId;
const isSource = (ctx: Ctx, f: RequestFacts) => Boolean(ctx.actingLocationId) && f.lines.some((l) => l.sourceId === ctx.actingLocationId);
/** Что источник ещё должен: его строки, не отгруженные целиком и не закрытые. */
const owedBy = (ctx: Ctx, f: RequestFacts) => f.lines.filter((l) => l.sourceId !== null && l.sourceId === ctx.actingLocationId && !lineFinished(l));
const nothingDone = (f: RequestFacts) => !f.lines.some(lineStarted);

function toView(ctx: Ctx, f: RequestFacts, blind: Set<Id>, explanations: RequestView['explanations']): RequestView {
  const status = effectiveStatus(f);
  const open = status === 'submitted' || status === 'in_progress';
  return { id: f.row.id, number: f.row.number, status, locationId: f.row.locationId, locationName: f.locationName, authorName: f.authorName,
    urgent: f.row.urgent, urgentReason: f.row.urgentReason, note: f.row.note, closedReason: f.row.closedReason, createdAt: f.row.createdAt.toISOString(),
    neededBy: f.row.neededBy, explanations,
    canCancel: status === 'submitted' && nothingDone(f) && isOwnPoint(ctx, f), canClose: open && (isOwnPoint(ctx, f) || owedBy(ctx, f).length > 0),
    lines: f.lines.map((l) => ({ id: l.id, productId: l.productId, productName: l.productName, unit: l.unit, qty: l.qty,
      shippedQty: blind.has(l.id) ? null : l.shipped,
      source: (l.sourceId ? { kind: 'location', id: l.sourceId, name: l.sourceName ?? '' } : { kind: 'purchaser' }) as RequestSource,
      state: lineState(l, status) })) };
}

const idSchema = z.object({ requestId: uuid });

/** Статус заявки и строк: своя точка, точка-источник или админ. */
export async function getRequest(ctx: Ctx, input: { requestId: Id }): Promise<Result<RequestView>> {
  const parsed = idSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const f = await readRequest(tx, parsed.data.requestId);
    if (!f) return err('NOT_FOUND');
    if (ctx.actor.role !== 'admin' && !isOwnPoint(ctx, f) && !isSource(ctx, f)) return err('FORBIDDEN');
    return ok(toView(ctx, f, await blindLineIds(tx, ctx, f), await explanationsByKey(tx, requestOverdueKey(f.row.id))));
  });
}

async function finish(ctx: Ctx, requestId: Id, to: 'cancelled' | 'closed', reason: string | null,
  allowed: (f: RequestFacts) => Result<void> | null): Promise<Result<void>> {
  return catchFailure(() => withTx(async (tx) => {
    const f = await readRequest(tx, requestId, true);
    if (!f) return err('NOT_FOUND');
    const refused = allowed(f);
    if (refused) return refused;
    await tx.update(requests).set({ status: to, closedReason: reason }).where(eq(requests.id, requestId));
    await recordEntityEvent(tx, ctx, { entity: 'request', entityId: requestId, kind: to, fromStatus: f.row.status, toStatus: to, reason });
    // Заявка закончилась — открытые задачи закупщика по её строкам больше не нужны; купленное остаётся купленным.
    await cancelTasksForRequestLines(tx, ctx, { requestId, reason: reason ?? `заявка № ${f.row.number} ${to === 'cancelled' ? 'отменена' : 'закрыта'}` });
    return ok(undefined);
  }));
}

/** Отмена своей точкой, пока ничего не отгружено и не куплено (история 62). */
export async function cancelRequest(ctx: Ctx, input: { requestId: Id; reason: string | null }): Promise<Result<void>> {
  const parsed = idSchema.extend({ reason: optionalText }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return finish(ctx, parsed.data.requestId, 'cancelled', parsed.data.reason, (f) => {
    if (!isOwnPoint(ctx, f) || !can(ctx.actor, 'request.create', { locationId: f.row.locationId })) return err('FORBIDDEN');
    if (effectiveStatus(f) !== 'submitted' || !nothingDone(f)) return err('CONFLICT', 'movement.err.cannotCancel');
    return null;
  });
}

/**
 * «Закрыть остаток» с причиной (история 64): точка-автор закрывает весь остаток заявки (строки всех источников и задачи закупщика);
 * источник — только то, что ещё должен сам: свои строки и задачи недостачи по ним. Закрыл последнее — заявка closed с этой причиной.
 */
export async function closeRequestRemainder(ctx: Ctx, input: { requestId: Id; reason: string }): Promise<Result<void>> {
  const parsed = idSchema.extend({ reason: reasonSchema }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { requestId, reason } = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const f = await readRequest(tx, requestId, true);
    if (!f) return err('NOT_FOUND');
    if (!isOwnPoint(ctx, f) && !isSource(ctx, f)) return err('FORBIDDEN');
    const status = effectiveStatus(f);
    if (status !== 'submitted' && status !== 'in_progress') return err('CONFLICT', 'movement.err.requestEnded', { meta: { status } });
    if (isOwnPoint(ctx, f)) {
      await tx.update(requests).set({ status: 'closed', closedReason: reason }).where(eq(requests.id, requestId));
      await recordEntityEvent(tx, ctx, { entity: 'request', entityId: requestId, kind: 'closed', fromStatus: f.row.status, toStatus: 'closed', reason });
      await cancelTasksForRequestLines(tx, ctx, { requestId, reason });
      return ok(undefined);
    }
    const owed = owedBy(ctx, f).map((l) => l.id);
    if (owed.length === 0) return err('CONFLICT', 'movement.err.requestEnded', { meta: { status } });
    await recordEntityEvent(tx, ctx, { entity: 'request', entityId: requestId, kind: 'lines_closed', reason,
      data: { lineIds: owed, locationId: ctx.actingLocationId, performedByAdmin: ctx.actor.role === 'admin' } });
    await cancelTasksForRequestLines(tx, ctx, { requestId, lineIds: owed, reason });
    await syncRequestStatus(tx, ctx, requestId, reason);
    return ok(undefined);
  }));
}

/** Заявки, где точка — источник и что-то осталось собрать: срочные → ближняя «Нужно к» (пустые в конце) → старые (R25). */
export async function listToPick(tx: Tx, locationId: Id) {
  const rows = await tx.execute(sql`
    SELECT r.id::text AS id, r.number, l.name AS from_name, r.urgent, r.needed_by::text AS needed_by, r.created_at, count(*)::int AS line_count
    FROM requests r JOIN request_lines rl ON rl.request_id = r.id JOIN locations l ON l.id = r.location_id
    WHERE rl.source_location_id = ${locationId} AND r.status IN ('submitted', 'in_progress') AND rl.shipped_qty < rl.qty
      AND NOT EXISTS (SELECT 1 FROM entity_events e WHERE e.entity = 'request' AND e.entity_id = r.id AND e.kind = 'lines_closed'
        AND e.data->'lineIds' ? rl.id::text)
    GROUP BY r.id, l.name ORDER BY r.urgent DESC, r.needed_by NULLS LAST, r.created_at, r.number`);
  return (rows.rows as Record<string, unknown>[]).map((r) => ({ requestId: String(r.id), number: Number(r.number), fromName: String(r.from_name),
    urgent: Boolean(r.urgent), lineCount: Number(r.line_count), createdAt: new Date(r.created_at as string).toISOString(),
    neededBy: (r.needed_by as string | null) ?? null }));
}

/** «Мои заявки» точки: последние 30 со статусом и числом строк. */
export async function listPointRequests(tx: Tx, locationId: Id) {
  const rows = await tx.select({ id: requests.id }).from(requests).where(eq(requests.locationId, locationId)).orderBy(desc(requests.createdAt)).limit(30);
  const out = [];
  for (const r of rows) {
    const f = (await readRequest(tx, r.id))!;
    const [last] = await tx.execute(sql`SELECT max(at) AS at FROM entity_events WHERE entity = 'request' AND entity_id = ${r.id}`).then((x) => x.rows as { at: string | null }[]);
    out.push({ requestId: f.row.id, number: f.row.number, status: effectiveStatus(f), urgent: f.row.urgent, lineCount: f.lines.length,
      createdAt: f.row.createdAt.toISOString(), updatedAt: new Date(last?.at ?? f.row.createdAt).toISOString() });
  }
  return out;
}

