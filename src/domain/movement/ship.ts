// Сборка и отгрузка (§10, истории 63–67, 70, 72): лист сборки, «Кто везёт» с PIN, недостача → задача, без заявки → тревога, возврат на склад.
import { eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requestLines } from '@/db/schema';
import { notify, raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { photoTimeFlag } from '@/domain/files';
import { verifyWorkerPin } from '@/domain/identity/workers';
import { can } from '@/domain/identity/permissions';
import { cancelDocument, createDocument, getBalancesTx, lockDocument, postMovements, reviseDocument, setPhotoFlag, type LineInput } from '@/domain/ledger';
import { catchFailure } from '@/domain/ledger/failure';
import { createTasks } from '@/domain/purchasing/tasks';
import { ensureMinStockTask } from '@/domain/purchasing/minStock';
import { recomputeForIncoming } from '@/domain/receiving';
import { correctionReplay, STALE_REVISION } from '@/domain/receiving/correctionKey';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, DocStatus, Id, Result } from '@/domain/platform/types';
import { activeWorkers, baseQty, EPS, invalid, isoTime, loadLocations, loadProducts, optionalText, photosOwned, qtyLineSchema, reasonSchema,
  round3, uuid } from './common';
import { isBookHidden } from './pointStock';
import { readRequest, syncRequestStatus } from './requests';
import { overdraftRefusal } from './stockOps';
import { PHOTO_REQUIRED_REASONS, REQUEST_LINES_MAX, RETURN_REASONS, SHIP_KINDS, type PickList, type ShipInput,
  type ShipResult } from './types';

const MS_PER_HOUR = 3_600_000;
const ACCEPTED: DocStatus[] = ['received', 'received_with_discrepancy'];
const RETURN_FROM = ['restaurant', 'market', 'cex'];

/** Лист сборки: строки этого источника — просили, отгружено, осталось, остаток по учёту; работники для «Кто везёт». */
export async function getPickList(ctx: Ctx, input: { requestId: Id }): Promise<Result<PickList>> {
  const from = ctx.actingLocationId;
  if (!from || !can(ctx.actor, 'request.pick', { locationId: from })) return err('FORBIDDEN');
  const parsed = z.object({ requestId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const f = await readRequest(tx, parsed.data.requestId);
    if (!f) return err('NOT_FOUND');
    const all = f.lines.filter((l) => l.sourceId === from);
    if (all.length === 0) return err('FORBIDDEN');
    const mine = all.filter((l) => !l.closed);
    if (f.row.status === 'closed' || f.row.status === 'cancelled' || mine.length === 0) {
      return err('CONFLICT', 'movement.err.requestEnded', { meta: { status: mine.length === 0 ? 'closed' : f.row.status } });
    }
    const locs = await loadLocations(tx, [from]);
    // Учёт не показывается, если точка его не ведёт или на ней идёт подсчёт инвентаризации (D10, кроме админа).
    const showBook = locs.get(from)?.tracksStock && !(await isBookHidden(tx, ctx, from));
    const book = showBook ? await getBalancesTx(tx, { locationId: from, productIds: mine.map((l) => l.productId) }) : null;
    const prods = await loadProducts(tx, mine.map((l) => l.productId));
    return ok({ requestId: f.row.id, number: f.row.number, toLocation: { id: f.row.locationId, name: f.locationName }, urgent: f.row.urgent,
      urgentReason: f.row.urgentReason, neededBy: f.row.neededBy ?? null, workers: await activeWorkers(tx, from),
      lines: mine.map((l) => ({ requestLineId: l.id, productId: l.productId, productName: l.productName, unit: l.unit,
        hasPieces: prods.get(l.productId)?.hasPieces ?? false, packUnits: prods.get(l.productId)?.packUnits ?? [], requested: l.qty, shipped: l.shipped,
        remaining: round3(Math.max(0, l.qty - l.shipped)), bookBalance: book ? (book.get(l.productId)?.qty ?? 0) : null })) });
  });
}

const carrierSchema = z.union([z.object({ workerId: uuid, pin: z.string().min(1, 'errors.field.required').max(12) }),
  z.object({ unsignedReason: reasonSchema }), z.object({ text: z.string().trim().min(2, 'movement.err.carrierText').max(120) })]);
const shipSchema = z.object({ idempotencyKey: uuid, kind: z.enum(SHIP_KINDS), requestId: uuid.nullable(), toLocationId: uuid,
  lines: z.array(qtyLineSchema.extend({ requestLineId: uuid.nullish() })).min(1, 'movement.err.noLines').max(REQUEST_LINES_MAX),
  reasonCode: z.enum(RETURN_REASONS).nullable(), reasonText: optionalText, photoIds: z.array(uuid).max(10), carrier: carrierSchema,
  overdraftConfirmed: z.boolean(), clientCreatedAt: isoTime });
type Ship = z.infer<typeof shipSchema>;

/** Поля, которые зависят от вида отгрузки (§10): без заявки — причина от 3 символов; возврат — код причины, «другое» — текст, порча и брак — фото. */
function kindFields(s: Ship): Result<never> | null {
  if (s.kind === 'by_request' && !s.requestId) return invalid({ requestId: 'errors.field.required' });
  if (s.kind === 'without_request' && (s.reasonText ?? '').length < 3) return invalid({ reasonText: 'movement.err.reasonShort' });
  if (s.kind !== 'return') return null;
  if (!s.reasonCode) return invalid({ reasonCode: 'errors.field.required' });
  if (s.reasonCode === 'other' && !s.reasonText) return invalid({ reasonText: 'errors.field.required' });
  if (PHOTO_REQUIRED_REASONS.includes(s.reasonCode) && s.photoIds.length === 0) return invalid({ photoIds: 'movement.err.photoRequired' });
  return null;
}

async function replayShip(tx: Tx, ctx: Ctx, key: string): Promise<Result<ShipResult> | null> {
  const found = await tx.execute(sql`SELECT id::text AS id, number, author_user_id::text AS author FROM documents WHERE idempotency_key = ${key}`);
  const row = found.rows[0] as { id: string; number: number; author: string } | undefined;
  if (!row) return null;
  if (row.author !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  return { ok: true, data: { documentId: row.id, number: Number(row.number), tasksCreated: 0 }, replayed: true };
}

type DocLine = LineInput & { qty: number };

/** Заявка под блокировкой и строки отгрузки по ней: только строки этого источника; недостача = остаток − собрано. */
async function requestPart(tx: Tx, s: Ship, from: Id, lines: DocLine[]) {
  const f = await readRequest(tx, s.requestId!, true);
  if (!f) return err('NOT_FOUND');
  if (f.row.status === 'closed' || f.row.status === 'cancelled') return err('CONFLICT', 'movement.err.requestEnded', { meta: { status: f.row.status } });
  if (!f.lines.some((l) => l.sourceId === from)) return err('FORBIDDEN');
  const mine = f.lines.filter((l) => l.sourceId === from && !l.closed);
  if (mine.length === 0) return err('CONFLICT', 'movement.err.requestEnded', { meta: { status: 'closed' } });
  if (s.toLocationId !== f.row.locationId) return invalid({ toLocationId: 'movement.err.badDestination' });
  const bad = lines.findIndex((l) => !mine.some((m) => m.id === l.requestLineId && m.productId === l.productId));
  if (bad >= 0) return invalid({ [`lines.${bad}.requestLineId`]: 'errors.field.invalid' });
  const shortage = mine.map((m) => {
    const remaining = round3(m.qty - m.shipped);
    const picked = lines.filter((l) => l.requestLineId === m.id).reduce((a, l) => a + l.qty, 0);
    return { line: m, qty: round3(remaining - picked) };
  }).filter((x) => x.qty > EPS);
  return ok({ facts: f, shortage });
}

/** Отгрузка: «в пути», остаток источника уменьшен; по заявке — заявка обновлена, недостача → задача закупщику с «куда» = источник. */
export async function ship(ctx: Ctx, input: ShipInput): Promise<Result<ShipResult>> {
  const from = ctx.actingLocationId;
  const perm = input?.kind === 'by_request' ? 'request.pick' : 'transfer.create';
  if (!from || !can(ctx.actor, perm, { locationId: from })) return err('FORBIDDEN');
  const parsed = shipSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  const refused = kindFields(s);
  if (refused) return refused;
  const settings = await getSettings();
  return catchFailure(() => withTx(async (tx) => {
    const replayed = await replayShip(tx, ctx, s.idempotencyKey);
    if (replayed) return replayed;
    const locs = await loadLocations(tx, [from, s.toLocationId]);
    const src = locs.get(from);
    const dst = locs.get(s.toLocationId);
    if (!src?.isActive) return err('FORBIDDEN');
    if (!dst?.isActive || dst.id === src.id) return invalid({ toLocationId: 'movement.err.badDestination' });
    if (s.kind === 'return' && (!RETURN_FROM.includes(src.type) || dst.type !== 'warehouse')) return invalid({ toLocationId: 'movement.err.returnToWarehouse' });
    const prods = await loadProducts(tx, s.lines.map((l) => l.productId));
    const fields: Record<string, string> = {};
    const all = s.lines.map((l, i) => {
      const p = prods.get(l.productId);
      if (!p) { fields[`lines.${i}.productId`] = 'errors.field.invalid'; return null; }
      const q = baseQty(p, l, s.kind === 'by_request');
      if (!q.ok) { fields[`lines.${i}.qty`] = q.key; return null; }
      return { productId: p.id, qty: q.qty, enteredQty: l.qty, enteredUnit: l.unit ?? null, pieces: l.pieces ?? null, pieceWeights: l.pieceWeights ?? null,
        requestLineId: s.kind === 'by_request' ? (l.requestLineId ?? null) : null } satisfies DocLine;
    });
    if (Object.keys(fields).length > 0) return invalid(fields);
    const lines = all.filter((l): l is NonNullable<typeof l> => l !== null);
    const part = s.kind === 'by_request' ? await requestPart(tx, s, from, lines) : null;
    if (part && !part.ok) return part;
    const docLines = lines.filter((l) => l.qty > EPS);
    if (docLines.length === 0) return invalid({ lines: 'movement.err.noLines' });
    if (!(await photosOwned(tx, ctx, s.photoIds))) return invalid({ photoIds: 'movement.err.photoNotYours' });
    const refused = await overdraftRefusal(tx, ctx, src, docLines, prods, s.overdraftConfirmed);
    if (refused) return refused;
    const workersAt = await activeWorkers(tx, from);
    if (workersAt.length > 0 && 'text' in s.carrier) return invalid({ carrier: 'movement.err.carrierWorker' });
    if (workersAt.length === 0 && !('text' in s.carrier)) return invalid({ carrier: 'movement.err.carrierText' });
    let carrierWorker: { workerId: Id; fullName: string } | null = null;
    if ('workerId' in s.carrier) {
      const pin = await verifyWorkerPin(tx, ctx, { workerId: s.carrier.workerId, pin: s.carrier.pin, locationId: from });
      if (!pin.ok) return pin; // попытка записана; документ не создан (§5, история 70)
      carrierWorker = pin.data;
    }
    const doc = await createDocument(tx, ctx, { type: 'transfer', kind: s.kind, status: 'in_transit', locationId: from, fromLocationId: from,
      toLocationId: dst.id, requestId: s.kind === 'by_request' ? s.requestId : null,
      carrier: carrierWorker ? { workerId: carrierWorker.workerId } : 'text' in s.carrier ? { text: s.carrier.text } : 'unsignedReason' in s.carrier
        ? { unsignedReason: s.carrier.unsignedReason } : null,
      reasonCode: s.kind === 'return' ? s.reasonCode : null, reasonText: s.reasonText,
      dueAt: new Date(ctx.now.getTime() + settings.thresholds.receiveDeadlineHours * MS_PER_HOUR),
      photos: s.photoIds.map((fileId) => ({ fileId, role: s.kind === 'return' ? 'damage' as const : 'goods' as const })),
      lines: docLines, idempotencyKey: s.idempotencyKey, clientCreatedAt: s.clientCreatedAt,
      eventData: carrierWorker ? { carrier: { workerId: carrierWorker.workerId, workerName: carrierWorker.fullName, pinAt: ctx.now.toISOString() } } : undefined });
    if (doc.replayed) return { ok: true, data: { documentId: doc.id, number: doc.number, tasksCreated: 0 }, replayed: true };
    await postMovements(tx, { documentId: doc.id });
    if (s.photoIds.length > 0) {
      await setPhotoFlag(tx, { documentId: doc.id, flag: await photoTimeFlag(tx, { fileIds: s.photoIds, operationAt: new Date(s.clientCreatedAt) }) });
    }
    let tasksCreated = 0;
    if (part?.ok) tasksCreated = await applyToRequest(tx, ctx, { part: part.data, lines: docLines, from, documentId: doc.id, number: doc.number });
    if (s.kind === 'without_request') {
      await raise(tx, { type: 'transfer_without_request', dedupeKey: `transfer_without_request:${doc.id}`, at: ctx.now, locationId: from, documentId: doc.id,
        responsibleUserId: ctx.actor.userId, data: { from: src.name, to: dst.name, lineCount: docLines.length, reason: s.reasonText } });
    }
    if (src.tracksStock) for (const id of new Set(docLines.map((l) => l.productId))) await ensureMinStockTask(tx, ctx, { productId: id, locationId: from });
    await notify(tx, { to: { locationId: dst.id }, kind: 'incoming', payload: { documentId: doc.id, type: 'transfer', number: doc.number }, at: ctx.now });
    return ok({ documentId: doc.id, number: doc.number, tasksCreated });
  }));
}

type Part = { facts: NonNullable<Awaited<ReturnType<typeof readRequest>>>; shortage: { line: { id: Id; productId: Id }; qty: number }[] };

/** Отгружено по строкам заявки, недостача — задачи (одна открытая на строку), статус заявки, уведомление автору. */
async function applyToRequest(tx: Tx, ctx: Ctx, a: { part: Part; lines: DocLine[]; from: Id; documentId: Id; number: number }): Promise<number> {
  await addShipped(tx, a.lines.map((l) => ({ requestLineId: l.requestLineId!, qty: l.qty })));
  const open = a.part.shortage.length ? await tx.execute(sql`SELECT request_line_id::text AS id FROM purchase_tasks WHERE origin = 'shortage'
    AND status IN ('open', 'in_progress') AND request_line_id IN (${sql.join(a.part.shortage.map((x) => sql`${x.line.id}::uuid`), sql`, `)})`) : { rows: [] };
  const taken = new Set((open.rows as { id: string }[]).map((r) => r.id));
  const drafts = a.part.shortage.filter((x) => !taken.has(x.line.id)).map((x) => ({ productId: x.line.productId, qty: x.qty, toLocationId: a.from,
    origin: 'shortage' as const, requestLineId: x.line.id, urgent: a.part.facts.row.urgent, urgentReason: a.part.facts.row.urgentReason }));
  const ids = await createTasks(tx, ctx, drafts);
  await syncRequestStatus(tx, ctx, a.part.facts.row.id);
  await notify(tx, { to: { userIds: [a.part.facts.row.authorUserId] }, kind: 'request_progress',
    payload: { requestId: a.part.facts.row.id, number: a.part.facts.row.number, documentId: a.documentId, documentNumber: a.number }, at: ctx.now });
  return ids.length;
}

async function addShipped(tx: Tx, deltas: { requestLineId: Id; qty: number }[]): Promise<void> {
  for (const d of deltas) {
    if (!d.requestLineId || Math.abs(d.qty) < EPS) continue;
    await tx.update(requestLines).set({ shippedQty: sql`${requestLines.shippedQty} + ${d.qty}` }).where(eq(requestLines.id, d.requestLineId));
  }
}

type TransferDoc = Awaited<ReturnType<typeof lockDocument>>;
/**
 * Автор отгрузки по §7 — точка-отправитель: сам автор, сотрудник этой точки с правом отгрузки или админ. Единственное правило прав на
 * исправление и отмену отгрузки: домен и кнопки документа (transferRights) зовут его.
 */
export const isSenderSide = (ctx: Ctx, doc: Pick<TransferDoc, 'location' | 'author'>): boolean => ctx.actor.role === 'admin' || doc.author.userId === ctx.actor.userId
  || (ctx.actingLocationId === doc.location.id && can(ctx.actor, 'transfer.create', { locationId: doc.location.id }));

/** Отгрузка, уже под блокировкой: кто может её править (§7) — отправитель или админ до приёмки; после — только админ с причиной. */
function correctable(ctx: Ctx, doc: TransferDoc, reason: string | null) {
  if (doc.type !== 'transfer') return err('NOT_FOUND');
  if (doc.status === 'cancelled') return err('CONFLICT', 'ledger.statusChanged', { meta: { status: doc.status } });
  const accepted = ACCEPTED.includes(doc.status);
  if (!accepted) return isSenderSide(ctx, doc) ? ok({ doc, accepted }) : err('FORBIDDEN');
  if (ctx.actor.role !== 'admin') return err('FORBIDDEN', 'movement.err.alreadyReceived');
  if (!reason) return invalid({ reason: 'errors.field.required' });
  return ok({ doc, accepted });
}

async function requestOf(tx: Tx, lineIds: Id[]): Promise<Id | null> {
  if (lineIds.length === 0) return null;
  const [row] = await tx.select({ requestId: requestLines.requestId }).from(requestLines).where(inArray(requestLines.id, lineIds)).limit(1);
  if (row) await readRequest(tx, row.requestId, true); // блокировка заявки после документа (порядок блокировок)
  return row?.requestId ?? null;
}

const correctSchema = z.object({ idempotencyKey: uuid, documentId: uuid, expectedRevision: z.number().int().positive(),
  lines: z.array(qtyLineSchema.extend({ requestLineId: uuid.nullish() })).min(1, 'movement.err.noLines').max(REQUEST_LINES_MAX), reason: optionalText,
  /** Разрешение учредителя на правку закрытого месяца (`movement.requestStockEdit`); проверяет ledger. */
  closedEditId: uuid.nullish() });

/**
 * Исправление отгрузки: новая версия, движения и заявка пересчитаны; после приёмки — пересчёт сверки. expectedRevision — версия, на которой
 * открыта форма (другая — CONFLICT «Документ уже изменён — обновите страницу»); тот же ключ того же человека — прежний ответ с replayed.
 */
export async function correctTransfer(ctx: Ctx, input: { idempotencyKey: string; documentId: Id; expectedRevision: number; lines: ShipInput['lines'];
  reason: string | null; closedEditId?: Id | null }): Promise<Result<{ revision: number }>> {
  const parsed = correctSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const c = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const lockedDoc = await lockDocument(tx, c.documentId);
    const replayed = await correctionReplay(tx, ctx, lockedDoc.id, c.idempotencyKey);
    if (replayed) return { ok: true as const, data: replayed, replayed: true };
    const locked = correctable(ctx, lockedDoc, c.reason);
    if (!locked.ok) return locked;
    const { doc, accepted } = locked.data;
    if (doc.revision !== c.expectedRevision) return err('CONFLICT', STALE_REVISION, { meta: { revision: doc.revision } });
    const prods = await loadProducts(tx, c.lines.map((l) => l.productId));
    const fields: Record<string, string> = {};
    const taken = new Set<number>();
    const lines = c.lines.map((l, i) => {
      const p = prods.get(l.productId);
      const q = p ? baseQty(p, l) : { ok: false as const, key: 'errors.field.invalid' };
      if (!q.ok) { fields[`lines.${i}.qty`] = q.key; return null; }
      // Своя прежняя строка: товар может стоять в отгрузке несколькими строками заявки. Новая строка берёт ещё не занятую прежнюю —
      // названную `requestLineId` (её шлёт форма), иначе по порядку; первая попавшаяся с этим товаром собрала бы «отгружено» всех строк.
      const mine = (x: (typeof doc.lines)[number]) => x.productId === l.productId && (!l.requestLineId || x.requestLineId === l.requestLineId);
      const at = doc.lines.findIndex((x, j) => !taken.has(j) && mine(x));
      const old = at >= 0 ? doc.lines[at] : doc.lines.find(mine);
      if (l.requestLineId && !old) { fields[`lines.${i}.requestLineId`] = 'errors.field.invalid'; return null; }
      taken.add(at);
      return { productId: l.productId, qty: q.qty, enteredQty: l.qty, enteredUnit: l.unit ?? null, pieces: l.pieces ?? null,
        pieceWeights: l.pieceWeights ?? null, requestLineId: old?.requestLineId ?? null } satisfies DocLine;
    });
    if (Object.keys(fields).length > 0) return invalid(fields);
    const next = lines.filter((l): l is NonNullable<typeof l> => l !== null);
    const lineIds = [...new Set(doc.lines.map((l) => l.requestLineId).filter((x): x is string => Boolean(x)))];
    const requestId = await requestOf(tx, lineIds);
    const { revision } = await reviseDocument(tx, ctx, { documentId: doc.id, lines: next, reason: c.reason, eventData: { correctionKey: c.idempotencyKey },
      closedEditId: c.closedEditId });
    await addShipped(tx, lineIds.map((id) => ({ requestLineId: id,
      qty: round3(next.filter((l) => l.requestLineId === id).reduce((a, l) => a + l.qty, 0) - doc.lines.filter((l) => l.requestLineId === id).reduce((a, l) => a + (l.qty ?? 0), 0)) })));
    if (requestId) await syncRequestStatus(tx, ctx, requestId);
    if (accepted) await recomputeForIncoming(tx, ctx, { incomingDocumentId: doc.id });
    for (const id of new Set([...doc.lines, ...next].map((l) => l.productId))) await ensureMinStockTask(tx, ctx, { productId: id, locationId: doc.location.id });
    return ok({ revision });
  }));
}

/** Отмена отгрузки до приёмки — отправитель или админ; после приёмки — только исправление админом (CONFLICT, §7). */
export async function cancelTransfer(ctx: Ctx, input: { documentId: Id; reason: string; closedEditId?: Id | null }): Promise<Result<void>> {
  const parsed = z.object({ documentId: uuid, reason: reasonSchema, closedEditId: uuid.nullish() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const doc = await lockDocument(tx, parsed.data.documentId);
    if (doc.type !== 'transfer') return err('NOT_FOUND');
    if (!isSenderSide(ctx, doc)) return err('FORBIDDEN');
    if (doc.status !== 'in_transit') return err('CONFLICT', ACCEPTED.includes(doc.status) ? 'movement.err.alreadyReceived' : 'ledger.statusChanged', { meta: { status: doc.status } });
    const lineIds = [...new Set(doc.lines.map((l) => l.requestLineId).filter((x): x is string => Boolean(x)))];
    const requestId = await requestOf(tx, lineIds);
    await cancelDocument(tx, ctx, { documentId: doc.id, reason: parsed.data.reason, closedEditId: parsed.data.closedEditId });
    await addShipped(tx, doc.lines.filter((l) => l.requestLineId).map((l) => ({ requestLineId: l.requestLineId!, qty: -(l.qty ?? 0) })));
    if (requestId) await syncRequestStatus(tx, ctx, requestId);
    return ok(undefined);
  }));
}
