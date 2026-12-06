// Внутренние функции ledger (правило 3): зовутся в транзакции вызывающего модуля, права не проверяют.
// Документы, строки и движения пишет только этот файл (правило границ 2).
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { documentEvents, documentLines, documentPhotos, documents, stockMovements, users } from '@/db/schema';
import { isPerformedByAdmin } from '@/domain/identity/context';
import { nextNumber, type Tx } from '@/domain/platform';
import type { Ctx, DocStatus, DocType, Id, SysCtx } from '@/domain/platform/types';
import { fail } from './failure';
import { assertStockMonthOpen, netMovementsOf, sameMovements, stockMonthStatus } from './stockMonth';
import type { DocumentDraft, HeaderPatch, HeaderSnapshot, LineInput, PhotoFlag } from './types';

type DocRow = typeof documents.$inferSelect;

/**
 * Движение остатка по виду документа (§7): +1 приход в точку документа, −1 расход, 0 — не двигает, diff — разница инвентаризации,
 * line — знак строки (`document_lines.direction`): разделка и выпуск по рецепту в одной записи списывают сырьё и приходуют результат.
 */
const MOVEMENT_RULE: Record<DocType, 1 | -1 | 0 | 'diff' | 'line'> = {
  purchase: 0, receipt: 1, transfer: -1, supplier_return: -1, issue: -1, output: 1, write_off: -1, inventory: 'diff',
  cutting: 'line', production: 'line', sale: -1,
};

/** Событие «движения записаны»: по нему исправление понимает, что документ двигал остаток. */
export const MOVEMENTS_EVENT = 'movements';
const QTY_SCALE = 1000;
const roundQty = (value: number) => Math.round(value * QTY_SCALE) / QTY_SCALE;
const actorId = (ctx: Ctx | SysCtx) => ('actor' in ctx ? ctx.actor.userId : null);

export function headerOf(doc: DocRow): HeaderSnapshot {
  return { supplierId: doc.supplierId, toLocationId: doc.toLocationId, invoiceNumber: doc.invoiceNumber, receiptTotal: doc.receiptTotal,
    noReceipt: doc.noReceipt, totalMismatchReason: doc.totalMismatchReason, deliveryDate: doc.deliveryDate, deliveryNote: doc.deliveryNote,
    paymentMethod: doc.paymentMethod, paymentLegalEntityId: doc.paymentLegalEntityId };
}

function lineRows(documentId: Id, revision: number, lines: LineInput[], now: Date) {
  return lines.map((l, i) => ({
    documentId, revision, lineNo: i + 1, productId: l.productId, qty: l.qty, pieces: l.pieces ?? null, pieceWeights: l.pieceWeights ?? null,
    enteredQty: l.enteredQty ?? null, enteredUnit: l.enteredUnit ?? null, pricePerUnit: l.pricePerUnit ?? null, orderedQty: l.orderedQty ?? null,
    taskIds: l.taskIds ?? null, requestLineId: l.requestLineId ?? null, workerId: l.workerId ?? null, overTaskReason: l.overTaskReason ?? null,
    priceConfirmed: l.priceConfirmed ?? false, notReceived: l.notReceived ?? false, note: l.note ?? null, direction: l.direction ?? null, createdAt: now,
  }));
}

function carrierColumns(carrier: DocumentDraft['carrier']) {
  return {
    carrierWorkerId: carrier && 'workerId' in carrier ? carrier.workerId : null,
    carrierText: carrier && 'text' in carrier ? carrier.text : null,
    carrierUnsignedReason: carrier && 'unsignedReason' in carrier ? carrier.unsignedReason : null,
  };
}

async function findByKey(tx: Tx, ctx: Ctx, key: string): Promise<{ id: Id; number: number; replayed: true } | null> {
  const [found] = await tx.select({ id: documents.id, number: documents.number, author: documents.authorUserId })
    .from(documents).where(eq(documents.idempotencyKey, key));
  if (!found) return null;
  if (found.author !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
  return { id: found.id, number: found.number, replayed: true };
}

/** Новый документ: номер своего вида, время сервера и телефона, автор, сессия, устройство; тот же ключ от того же автора — прежний документ. */
export async function createDocument(tx: Tx, ctx: Ctx, draft: DocumentDraft): Promise<{ id: Id; number: number; replayed: boolean }> {
  const existing = await findByKey(tx, ctx, draft.idempotencyKey);
  if (existing) return existing;
  assertLineDirections(draft.type, draft.lines);
  const performedByAdmin = isPerformedByAdmin(ctx);
  const number = await nextNumber(tx, draft.type);
  const [row] = await tx.insert(documents).values({
    type: draft.type, kind: draft.kind ?? null, number, status: draft.status, currentRevision: 1,
    locationId: draft.locationId, fromLocationId: draft.fromLocationId ?? null, toLocationId: draft.toLocationId ?? null,
    supplierId: draft.supplierId ?? null, customerId: draft.customerId ?? null, sourceDocumentId: draft.sourceDocumentId ?? null, requestId: draft.requestId ?? null,
    authorUserId: ctx.actor.userId, workerId: draft.workerId ?? null, ...carrierColumns(draft.carrier),
    invoiceNumber: draft.invoiceNumber ?? null, receiptTotal: draft.receiptTotal ?? null, noReceipt: draft.noReceipt ?? false,
    totalMismatchReason: draft.totalMismatchReason ?? null, reasonCode: draft.reasonCode ?? null, reasonText: draft.reasonText ?? null,
    deliveryDate: draft.deliveryDate ?? null, deliveryNote: draft.deliveryNote ?? null, paymentMethod: draft.paymentMethod ?? null, paymentLegalEntityId: draft.paymentLegalEntityId ?? null, dueAt: draft.dueAt ?? null,
    withoutTask: draft.withoutTask ?? false, performedByAdmin, isBlind: draft.type === 'receipt' ? !performedByAdmin : null,
    createdAt: ctx.now, clientCreatedAt: draft.clientCreatedAt ? new Date(draft.clientCreatedAt) : null,
    sessionId: ctx.actor.sessionId, deviceId: ctx.actor.deviceId, idempotencyKey: draft.idempotencyKey,
  }).onConflictDoNothing({ target: documents.idempotencyKey }).returning({ id: documents.id });
  if (!row) return (await findByKey(tx, ctx, draft.idempotencyKey))!; // гонка двух одинаковых отправок
  if (draft.lines.length > 0) await tx.insert(documentLines).values(lineRows(row.id, 1, draft.lines, ctx.now));
  if (draft.photos?.length) {
    await tx.insert(documentPhotos).values(draft.photos.map((p) => ({ documentId: row.id, revision: 1, fileId: p.fileId, role: p.role })));
  }
  await tx.insert(documentEvents).values({ documentId: row.id, at: ctx.now, actorUserId: ctx.actor.userId, kind: 'created', toStatus: draft.status,
    data: { ...draft.eventData, clientSentAt: draft.clientSentAt ?? draft.clientCreatedAt ?? null } });
  return { id: row.id, number, replayed: false };
}

/** Строка документа под блокировкой (SELECT … FOR UPDATE). */
export async function lockRow(tx: Tx, documentId: Id): Promise<DocRow> {
  const [doc] = await tx.select().from(documents).where(eq(documents.id, documentId)).for('update');
  if (!doc) fail('NOT_FOUND');
  return doc;
}

/** Кто и когда последним поменял статус — для CONFLICT {status, by, at}. */
async function conflict(tx: Tx, doc: DocRow): Promise<never> {
  const [last] = await tx.select({ at: documentEvents.at, by: users.fullName }).from(documentEvents)
    .leftJoin(users, eq(users.id, documentEvents.actorUserId))
    .where(and(eq(documentEvents.documentId, doc.id), sql`${documentEvents.toStatus} is not null`))
    .orderBy(desc(documentEvents.id)).limit(1);
  return fail('CONFLICT', 'ledger.statusChanged', { status: doc.status, by: last?.by ?? null, at: last?.at.toISOString() ?? null });
}

const ACCEPTED: DocStatus[] = ['received', 'received_with_discrepancy'];

/** Переход статуса под блокировкой строки; статус уже не прежний → CONFLICT {status, by, at}. */
export async function transition(tx: Tx, ctx: Ctx | SysCtx, args: { documentId: Id; from: DocStatus[]; to: DocStatus;
  event: string; reason?: string | null; data?: object }): Promise<void> {
  const doc = await lockRow(tx, args.documentId);
  if (!args.from.includes(doc.status)) await conflict(tx, doc);
  await tx.update(documents).set({
    status: args.to,
    ...(ACCEPTED.includes(args.to) && !doc.acceptedAt ? { acceptedAt: ctx.now } : {}),
    ...(args.to === 'cancelled' ? { cancelledAt: ctx.now } : {}),
  }).where(eq(documents.id, doc.id));
  await tx.insert(documentEvents).values({ documentId: doc.id, at: ctx.now, actorUserId: actorId(ctx), kind: args.event,
    fromStatus: doc.status, toStatus: args.to, reason: args.reason ?? null, data: args.data ?? null });
}

/** Остаток точки по товару — сумма движений. */
export async function getBalance(tx: Tx, args: { locationId: Id; productId: Id }): Promise<{ qty: number; pieces: number }> {
  const map = await getBalancesTx(tx, { locationId: args.locationId, productIds: [args.productId] });
  return map.get(args.productId) ?? { qty: 0, pieces: 0 };
}

export async function getBalancesTx(tx: Tx, args: { locationId: Id; productIds?: Id[] }): Promise<Map<Id, { qty: number; pieces: number }>> {
  const where = args.productIds
    ? and(eq(stockMovements.locationId, args.locationId), inArray(stockMovements.productId, args.productIds))
    : eq(stockMovements.locationId, args.locationId);
  const rows = await tx.select({ productId: stockMovements.productId, qty: sql<string>`sum(${stockMovements.qtyDelta})`,
    pieces: sql<string>`sum(${stockMovements.piecesDelta})` }).from(stockMovements).where(where).groupBy(stockMovements.productId);
  return new Map(rows.map((r) => [r.productId, { qty: roundQty(Number(r.qty)), pieces: Number(r.pieces) }]));
}

export async function hasMovements(tx: Tx, args: { locationId: Id }): Promise<boolean> {
  const [row] = await tx.select({ one: sql`1` }).from(stockMovements).where(eq(stockMovements.locationId, args.locationId)).limit(1);
  return Boolean(row);
}

async function currentLines(tx: Tx, doc: DocRow) {
  return tx.select().from(documentLines)
    .where(and(eq(documentLines.documentId, doc.id), eq(documentLines.revision, doc.currentRevision))).orderBy(documentLines.lineNo);
}

/** Пространство advisory-блокировок остатка точки (первый ключ pg_advisory_xact_lock), чтобы не совпасть с другими блокировками. */
const STOCK_LOCK_NAMESPACE = 7001;

/**
 * Любое движение точки пишется под блокировкой этой точки до конца транзакции: инвентаризация читает книжный остаток
 * и пишет разницу, и приход в ту же точку между чтением и вставкой не ломает «остаток = насчитано» (§7).
 * Точки берутся по порядку — две транзакции с несколькими точками не ждут друг друга по кругу.
 */
async function lockStock(tx: Tx, locationIds: Id[]): Promise<void> {
  for (const locationId of [...new Set(locationIds)].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(${STOCK_LOCK_NAMESPACE}, hashtext(${locationId}))`);
  }
}

/** Движения текущей версии по правилу вида (§7). at — момент движения, по умолчанию время создания документа. */
export async function postMovements(tx: Tx, args: { documentId: Id; at?: Date }): Promise<void> {
  const [doc] = await tx.select().from(documents).where(eq(documents.id, args.documentId));
  if (!doc) fail('NOT_FOUND');
  await writeMovements(tx, doc, doc.currentRevision, args.at ?? doc.createdAt);
}

/**
 * Знак строки проверяется при записи строк (документ и исправление), а не только при движениях: у вида с правилом `line`
 * знак обязателен, у остальных видов — пуст. Иначе — ошибка вызывающего кода (VALIDATION `ledger.err.lineDirection`).
 */
function assertLineDirections(type: DocType, lines: LineInput[]): void {
  const byLine = MOVEMENT_RULE[type] === 'line';
  const bad = lines.some((l) => (byLine ? l.direction !== 1 && l.direction !== -1 : l.direction !== undefined && l.direction !== null));
  if (bad) fail('VALIDATION', 'ledger.err.lineDirection');
}

/** Знак строки у правила `line`; строка без знака — ошибка вызывающего кода (VALIDATION `ledger.err.lineDirection`). */
function lineSign(direction: number | null): 1 | -1 {
  if (direction !== 1 && direction !== -1) fail('VALIDATION', 'ledger.err.lineDirection');
  return direction;
}

async function writeMovements(tx: Tx, doc: DocRow, revision: number, at: Date): Promise<void> {
  const rule = MOVEMENT_RULE[doc.type];
  if (rule === 0) return;
  await lockStock(tx, [doc.locationId]);
  const lines = await currentLines(tx, { ...doc, currentRevision: revision });
  const book = rule === 'diff' ? await getBalancesTx(tx, { locationId: doc.locationId, productIds: lines.map((l) => l.productId) }) : null;
  const rows = lines.map((l) => {
    const before = book?.get(l.productId) ?? { qty: 0, pieces: 0 };
    const sign = rule === 'line' ? lineSign(l.direction) : rule;
    const qtyDelta = sign === 'diff' ? roundQty(l.qty - before.qty) : sign * l.qty;
    const piecesDelta = sign === 'diff' ? (l.pieces === null ? 0 : l.pieces - before.pieces) : sign * (l.pieces ?? 0);
    return { documentId: doc.id, revision, locationId: doc.locationId, productId: l.productId, qtyDelta, piecesDelta, at };
  }).filter((r) => r.qtyDelta !== 0 || r.piecesDelta !== 0);
  if (rows.length > 0) await tx.insert(stockMovements).values(rows);
  await tx.insert(documentEvents).values({ documentId: doc.id, at, kind: MOVEMENTS_EVENT, data: { revision } });
}

async function hasPostedMovements(tx: Tx, documentId: Id): Promise<boolean> {
  const [row] = await tx.select({ one: sql`1` }).from(documentEvents)
    .where(and(eq(documentEvents.documentId, documentId), eq(documentEvents.kind, MOVEMENTS_EVENT))).limit(1);
  return Boolean(row);
}

/** Месяц документа и закрыт ли он для правки: месяц закрыт и документ уже двигал остаток (закупка и неначатый подсчёт — открыты). */
export async function stockMonthLockOf(tx: Tx, doc: Pick<DocRow, 'id' | 'createdAt'>): Promise<{ month: string; closed: boolean }> {
  const { month, periodId } = await stockMonthStatus(tx, doc);
  return { month, closed: periodId !== null && (await hasPostedMovements(tx, doc.id)) };
}

/** Обратные движения версии: сумма по (точка, товар) с обратным знаком. */
async function reverseMovements(tx: Tx, doc: DocRow, revision: number, at: Date): Promise<void> {
  const net = await tx.select({ locationId: stockMovements.locationId, productId: stockMovements.productId,
    qty: sql<string>`sum(${stockMovements.qtyDelta})`, pieces: sql<string>`sum(${stockMovements.piecesDelta})` })
    .from(stockMovements).where(and(eq(stockMovements.documentId, doc.id), eq(stockMovements.revision, revision)))
    .groupBy(stockMovements.locationId, stockMovements.productId);
  const rows = net.map((n) => ({ documentId: doc.id, revision, locationId: n.locationId, productId: n.productId,
    qtyDelta: -roundQty(Number(n.qty)), piecesDelta: -Number(n.pieces), at })).filter((r) => r.qtyDelta !== 0 || r.piecesDelta !== 0);
  await lockStock(tx, rows.map((r) => r.locationId));
  if (rows.length > 0) await tx.insert(stockMovements).values(rows);
}

const PATCH_COLUMNS = ['supplierId', 'toLocationId', 'invoiceNumber', 'receiptTotal', 'noReceipt', 'totalMismatchReason', 'deliveryDate', 'deliveryNote',
  'paymentMethod', 'paymentLegalEntityId'] as const;

/**
 * Исправление = новая версия: строки заново с revision + 1, прежняя шапка — в document_events (revised, data.before), движения пересчитаны.
 * Закрытый месяц (`ledger/stockMonth.ts`): исправление `kind: 'edit'`, меняющее движения (сумма по точке и товару), требует
 * разрешения `closedEditId`; оно ложится в `data` события. `kind: 'acceptance'` (приёмка покупателем) — новое событие, не правка.
 */
export async function reviseDocument(tx: Tx, ctx: Ctx, args: { documentId: Id; lines: LineInput[]; reason: string | null;
  patch?: HeaderPatch; eventData?: Record<string, unknown>; closedEditId?: Id | null; kind?: 'edit' | 'acceptance' }): Promise<{ revision: number }> {
  const doc = await lockRow(tx, args.documentId);
  if (doc.status === 'cancelled') await conflict(tx, doc);
  assertLineDirections(doc.type, args.lines);
  const posted = await hasPostedMovements(tx, doc.id);
  const monthClosed = posted && (args.kind ?? 'edit') === 'edit' && (await stockMonthStatus(tx, doc)).periodId !== null;
  const before = monthClosed ? await netMovementsOf(tx, doc.id, doc.currentRevision) : null;
  const revision = doc.currentRevision + 1;
  const patch = args.patch ?? {};
  const header = Object.fromEntries(PATCH_COLUMNS.filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]));
  await tx.update(documents).set({ ...header, currentRevision: revision }).where(eq(documents.id, doc.id));
  if (args.lines.length > 0) await tx.insert(documentLines).values(lineRows(doc.id, revision, args.lines, ctx.now));
  const photos = patch.photos
    ?? (await tx.select({ fileId: documentPhotos.fileId, role: documentPhotos.role }).from(documentPhotos)
      .where(and(eq(documentPhotos.documentId, doc.id), eq(documentPhotos.revision, doc.currentRevision))));
  if (photos.length > 0) await tx.insert(documentPhotos).values(photos.map((p) => ({ documentId: doc.id, revision, fileId: p.fileId, role: p.role })));
  await tx.insert(documentEvents).values({ documentId: doc.id, at: ctx.now, actorUserId: ctx.actor.userId, kind: 'revised',
    reason: args.reason, data: { ...args.eventData, revision, before: headerOf(doc), ...(monthClosed && args.closedEditId ? { closedEditId: args.closedEditId } : {}) } });
  if (posted) {
    await reverseMovements(tx, doc, doc.currentRevision, ctx.now);
    await writeMovements(tx, { ...doc, ...header }, revision, ctx.now);
  }
  // правка без изменения остатка (накладная, фото, шапка) закрытый месяц не трогает; иначе — откат всей транзакции
  if (before && !sameMovements(before, await netMovementsOf(tx, doc.id, revision))) {
    await assertStockMonthOpen(tx, { doc, closedEditId: args.closedEditId });
  }
  return { revision };
}

/** Отмена: обратные движения текущей версии и статус cancelled. Документ, двигавший остаток закрытого месяца, — только по разрешению. */
export async function cancelDocument(tx: Tx, ctx: Ctx, args: { documentId: Id; reason: string; closedEditId?: Id | null }): Promise<void> {
  const doc = await lockRow(tx, args.documentId);
  if (doc.status === 'cancelled') await conflict(tx, doc);
  const guarded = await hasPostedMovements(tx, doc.id);
  if (guarded) await assertStockMonthOpen(tx, { doc, closedEditId: args.closedEditId });
  await reverseMovements(tx, doc, doc.currentRevision, ctx.now);
  await tx.update(documents).set({ status: 'cancelled', cancelledAt: ctx.now }).where(eq(documents.id, doc.id));
  await tx.insert(documentEvents).values({ documentId: doc.id, at: ctx.now, actorUserId: ctx.actor.userId, kind: 'cancelled',
    fromStatus: doc.status, toStatus: 'cancelled', reason: args.reason, data: guarded && args.closedEditId ? { closedEditId: args.closedEditId } : null });
}

/** Метка «фото не с камеры?»: ставится один раз (триггер пускает photo_flag только из null). */
export async function setPhotoFlag(tx: Tx, args: { documentId: Id; flag: PhotoFlag }): Promise<void> {
  await tx.update(documents).set({ photoFlag: args.flag })
    .where(and(eq(documents.id, args.documentId), sql`${documents.photoFlag} is null`));
}
