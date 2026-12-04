// Закупка (§8): проверка, сохранение, исправление и отмена автором; тревоги в транзакции причины (§11).
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { documents, files } from '@/db/schema';
import { autoClose, notify, raise } from '@/domain/alerts';
import type { AlertType } from '@/domain/alerts/types';
import { getSettings, listLocations, listProducts, listSuppliers, qtyError } from '@/domain/catalog';
import type { Product } from '@/domain/catalog/types';
import { photoTimeFlag } from '@/domain/files';
import { can } from '@/domain/identity/permissions';
import { cancelDocument, catchFailure, createDocument, lockDocument, reviseDocument, setPhotoFlag, type LineInput } from '@/domain/ledger';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, DocStatus, Id, Result } from '@/domain/platform/types';
import { findDuplicate, priceRefs } from './refs';
import { asInput, kindRuleErrors, purchaseSchema, type ParsedPurchase } from './schema';
import { allocate, applyAllocation, readAllocation, roundQty, sumByTask, type TaskAllocation } from './allocation';
import { lockTasks } from './tasks';
import { BLOCK, type PurchaseInput, type PurchaseWarnings, type SubmitPurchaseResult, type TaskRow } from './types';
import { computePurchaseWarnings, lineBaseQty } from './warnings';

const MS_PER_HOUR = 3_600_000;
const NOT_ACCEPTED: DocStatus[] = ['ordered', 'in_transit'];
const invalid = (fields: Record<string, string>, meta?: Record<string, unknown>) => err('VALIDATION', 'errors.validation', { fields, meta });
const PURCHASE_PHOTO_PURPOSES = ['receipt', 'invoice', 'goods'];

/** Фото закупки — только свои загрузки с назначением закупки (чужой или несуществующий id — VALIDATION, а не сбой FK). */
async function photosOwned(tx: Tx, ctx: Ctx, fileIds: Id[]): Promise<boolean> {
  if (fileIds.length === 0) return true;
  const rows = await tx.select({ id: files.id, by: files.uploadedBy, purpose: files.purpose }).from(files).where(inArray(files.id, fileIds));
  return fileIds.every((id) => rows.some((r) => r.id === id && r.by === ctx.actor.userId && PURCHASE_PHOTO_PURPOSES.includes(r.purpose)));
}
const PHOTO_NOT_YOURS = { photos: 'purchasing.err.photoNotYours' };
type Prepared = { p: ParsedPurchase; products: Record<Id, Product>; baseQtys: number[]; settings: Awaited<ReturnType<typeof getSettings>> };

/** Вход, справочники и единицы: поставщик и «куда» активны, товары активны, упаковка известна, количество по единице. */
async function prepare(ctx: Ctx, input: PurchaseInput): Promise<Result<Prepared>> {
  if (!can(ctx.actor, 'purchase.create')) return err('FORBIDDEN');
  const parsed = purchaseSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const p = parsed.data;
  const fields = kindRuleErrors(p);
  const [settings, prods, sups, locs] = await Promise.all([getSettings(), listProducts(ctx, {}), listSuppliers(ctx, {}), listLocations(ctx, { activeOnly: true })]);
  if (!prods.ok || !sups.ok || !locs.ok) return err('FORBIDDEN');
  if (!sups.data.some((s) => s.id === p.supplierId && s.isActive)) fields.supplierId = 'errors.field.invalid';
  if (!locs.data.some((l) => l.id === p.toLocationId)) fields.toLocationId = 'errors.field.invalid';
  const products = Object.fromEntries(prods.data.map((x) => [x.id, x]));
  const baseQtys = p.lines.map((l, i) => {
    const product = products[l.productId];
    if (!product?.isActive) fields[`lines.${i}.productId`] = 'errors.field.invalid';
    else if (l.unit && l.unit !== product.baseUnit && !product.packUnits.some((u) => u.name === l.unit)) fields[`lines.${i}.unit`] = 'errors.field.invalid';
    const base = lineBaseQty(product, l);
    const qtyKey = product ? qtyError(l.unit && l.unit !== product.baseUnit ? base : l.qty, product.baseUnit) : null;
    if (qtyKey) fields[`lines.${i}.qty`] = qtyKey;
    return base;
  });
  if (Object.keys(fields).length > 0) return invalid(fields);
  return ok({ p, products, baseQtys, settings });
}

/** Задачи строк под блокировкой: открыты, тот же товар и то же «куда». released — прежняя раскладка исправляемой закупки (D05): она уже вернулась задачам. */
async function tasksFor(tx: Tx, p: ParsedPurchase, released: TaskAllocation = []): Promise<Result<{ rows: Awaited<ReturnType<typeof lockTasks>>; byId: Record<Id, TaskRow> }>> {
  const rows = await lockTasks(tx, [...new Set([...p.lines.flatMap((l) => l.taskIds ?? []), ...released.map((a) => a.taskId)])]);
  const back = sumByTask(released);
  const view = (t: (typeof rows)[number]) => { const purchasedQty = Math.max(0, roundQty(Number(t.purchasedQty) - (back.get(t.id) ?? 0)));
    return { purchasedQty, status: t.status === 'done' && purchasedQty < Number(t.qty) ? 'open' as const : t.status }; };
  const byId = Object.fromEntries(rows.map((t) => [t.id, { id: t.id, productId: t.productId, productName: '', qty: Number(t.qty),
    purchasedQty: view(t).purchasedQty, toLocationId: t.toLocationId, toLocationName: '', origin: t.origin, requestNumber: null, urgent: t.urgent,
    urgentReason: t.urgentReason, status: view(t).status, takenBy: null, createdAt: t.createdAt.toISOString() } satisfies TaskRow]));
  const fields: Record<string, string> = {};
  p.lines.forEach((l, i) => {
    const bad = (l.taskIds ?? []).some((id) => { const t = byId[id];
      return !t || !['open', 'in_progress'].includes(t.status) || t.productId !== l.productId || t.toLocationId !== p.toLocationId; });
    if (bad) fields[`lines.${i}.taskIds`] = 'purchasing.err.taskMismatch';
  });
  return Object.keys(fields).length > 0 ? invalid(fields) : ok({ rows, byId });
}

async function warningsIn(tx: Tx, ctx: Ctx, prep: Prepared, tasks: Record<Id, TaskRow>, excludeDocumentId: Id | null = null): Promise<PurchaseWarnings> {
  const { p, settings } = prep;
  const refs = await priceRefs(tx, { productIds: [...new Set(p.lines.map((l) => l.productId))], now: ctx.now, thresholds: settings.thresholds, timezone: settings.timezone, excludeDocumentId });
  return computePurchaseWarnings(asInput(p), { priceRefs: refs, products: prep.products, tasks, thresholds: settings.thresholds });
}

function blockingFields(w: PurchaseWarnings): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const l of w.lines) {
    if (l.priceSanity) fields[`lines.${l.index}.priceConfirmed`] = BLOCK.priceConfirm;
    if (l.overTask) fields[`lines.${l.index}.overTaskReason`] = BLOCK.overTaskReason;
  }
  if (w.total && !w.total.matches) fields.totalMismatchReason = BLOCK.totalReason;
  return fields;
}

/** Проверка без записи: предупреждения формы и дубль (только сервер). */
export async function checkPurchase(ctx: Ctx, input: PurchaseInput): Promise<Result<PurchaseWarnings>> {
  const prep = await prepare(ctx, input);
  if (!prep.ok) return prep;
  return catchFailure(() => withTx(async (tx) => {
    const tasks = await tasksFor(tx, prep.data.p);
    if (!tasks.ok) return tasks;
    const w = await warningsIn(tx, ctx, prep.data, tasks.data.byId);
    const { thresholds, timezone } = prep.data.settings;
    return ok({ ...w, duplicate: await findDuplicate(tx, { purchase: prep.data.p, baseQtys: prep.data.baseQtys, now: ctx.now, thresholds, timezone }) });
  }));
}

function lineInputs(prep: Prepared): LineInput[] {
  return prep.p.lines.map((l, i) => ({ productId: l.productId, qty: prep.baseQtys[i], pieces: l.pieces, enteredQty: l.qty, enteredUnit: l.unit,
    pricePerUnit: l.pricePerUnit, taskIds: l.taskIds?.length ? l.taskIds : null, overTaskReason: l.overTaskReason, priceConfirmed: l.priceConfirmed ?? false }));
}

/** Шапка закупки в полях ledger: у «купил сам» нет даты доставки, у заказа — чека. */
function header(p: ParsedPurchase, w: PurchaseWarnings) {
  const self = p.kind === 'self';
  return { supplierId: p.supplierId, toLocationId: p.toLocationId, invoiceNumber: p.invoiceNumber,
    receiptTotal: self && !p.noReceipt ? p.receiptTotal : null, noReceipt: self && p.noReceipt,
    totalMismatchReason: w.total && !w.total.matches ? p.totalMismatchReason : null,
    deliveryDate: self ? null : p.deliveryDate, deliveryNote: self ? null : p.deliveryNote, photos: p.photos };
}

async function raiseAlerts(tx: Tx, ctx: Ctx, args: { documentId: Id; p: ParsedPurchase; w: PurchaseWarnings; products: Record<Id, Product> }): Promise<AlertType[]> {
  const { documentId, p, w } = args;
  const common = { at: ctx.now, locationId: p.toLocationId, documentId, responsibleUserId: ctx.actor.userId };
  const raised: AlertType[] = [];
  const grown = w.lines.filter((l) => l.priceGrowth);
  if (grown.length > 0) {
    const lines = grown.map((l) => ({ productId: p.lines[l.index].productId, productName: args.products[p.lines[l.index].productId]?.name ?? '',
      price: p.lines[l.index].pricePerUnit, ...l.priceGrowth! }));
    const top = [...lines].sort((a, b) => b.pct - a.pct)[0];
    await raise(tx, { ...common, type: 'price_growth', dedupeKey: `price_growth:${documentId}`, productId: top.productId, data: {
      product: top.productName, newPrice: top.price, lastPrice: top.lastPrice, avgPrice: top.avgPrice, lastDate: top.lastDate, pct: top.pct,
      diff: top.lastPrice === null ? null : (top.price ?? 0) - top.lastPrice, lineCount: lines.length, lines } });
    raised.push('price_growth');
  }
  if (w.total && !w.total.matches) {
    await raise(tx, { ...common, type: 'receipt_total_mismatch', dedupeKey: `receipt_total_mismatch:${documentId}`,
      data: { linesSum: w.total.linesSum, receiptTotal: w.total.receiptTotal, diff: w.total.diff, reason: p.totalMismatchReason } });
    raised.push('receipt_total_mismatch');
  }
  if (w.duplicate) {
    await raise(tx, { ...common, type: 'purchase_duplicate', dedupeKey: `purchase_duplicate:${documentId}`,
      data: { otherNumber: w.duplicate.number, otherDate: w.duplicate.date, invoiceNumber: p.invoiceNumber } });
    raised.push('purchase_duplicate');
  }
  return raised;
}

async function replay(tx: Tx, ctx: Ctx, key: string): Promise<Result<SubmitPurchaseResult> | null> {
  const [doc] = await tx.select({ id: documents.id, number: documents.number, status: documents.status, author: documents.authorUserId })
    .from(documents).where(eq(documents.idempotencyKey, key));
  if (!doc) return null;
  if (doc.author !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  return { ok: true, data: { documentId: doc.id, number: doc.number, status: doc.status, alerts: [] }, replayed: true };
}

/** Сохранение: «купил сам» → в пути, заказ → заказано; проверки повторяются на сервере, тревоги — в той же транзакции. */
export async function submitPurchase(ctx: Ctx, input: PurchaseInput): Promise<Result<SubmitPurchaseResult>> {
  const prep = await prepare(ctx, input);
  if (!prep.ok) return prep;
  return catchFailure(() => withTx((tx) => submitInTx(tx, ctx, prep.data)));
}

/** То же в транзакции вызывающего (POST /api/purchases: фото и документ одной транзакцией). */
export async function submitInTx(tx: Tx, ctx: Ctx, prep: Prepared): Promise<Result<SubmitPurchaseResult>> {
  const { p, settings } = prep;
  const replayed = await replay(tx, ctx, p.idempotencyKey);
  if (replayed) return replayed;
  if (!(await photosOwned(tx, ctx, p.photos.map((ph) => ph.fileId)))) return invalid(PHOTO_NOT_YOURS);
  const tasks = await tasksFor(tx, p);
  if (!tasks.ok) return tasks;
  const w = await warningsIn(tx, ctx, prep, tasks.data.byId);
  if (w.blocking.length > 0) return invalid(blockingFields(w), { warnings: w });
  w.duplicate = await findDuplicate(tx, { purchase: p, baseQtys: prep.baseQtys, now: ctx.now, thresholds: settings.thresholds, timezone: settings.timezone });
  const status: DocStatus = p.kind === 'self' ? 'in_transit' : 'ordered';
  const allocation = allocate(p.lines, prep.baseQtys, tasks.data);
  const doc = await createDocument(tx, ctx, { type: 'purchase', kind: p.kind, status, locationId: p.toLocationId, ...header(p, w),
    dueAt: p.kind === 'self' ? new Date(ctx.now.getTime() + settings.thresholds.receiveDeadlineHours * MS_PER_HOUR) : null,
    withoutTask: !p.lines.some((l) => l.taskIds?.length), lines: lineInputs(prep), idempotencyKey: p.idempotencyKey,
    clientCreatedAt: p.clientCreatedAt, clientSentAt: p.clientSentAt, eventData: { taskAllocation: allocation } });
  if (doc.replayed) return { ok: true, data: { documentId: doc.id, number: doc.number, status, alerts: [] }, replayed: true };
  if (p.photos.length > 0) {
    const flag = await photoTimeFlag(tx, { fileIds: p.photos.map((ph) => ph.fileId), operationAt: new Date(p.clientCreatedAt) });
    await setPhotoFlag(tx, { documentId: doc.id, flag });
  }
  await applyAllocation(tx, ctx, { rows: tasks.data.rows, before: [], after: allocation, documentId: doc.id, reopenReason: '' });
  const alerts = await raiseAlerts(tx, ctx, { documentId: doc.id, p, w, products: prep.products });
  await notify(tx, { to: { locationId: p.toLocationId }, kind: 'incoming', payload: { documentId: doc.id, type: 'purchase', number: doc.number }, at: ctx.now });
  return ok({ documentId: doc.id, number: doc.number, status, alerts });
}

export { prepare as preparePurchase };

const docSchema = z.object({ documentId: z.uuid('errors.field.invalid') });

/** Своя закупка до приёмки; после приёмки — FORBIDDEN (исправление админом — таск 07). */
async function lockOwn(tx: Tx, ctx: Ctx, documentId: Id, allowAdmin: boolean) {
  const doc = await lockDocument(tx, documentId);
  if (doc.type !== 'purchase') return err('NOT_FOUND');
  const mine = doc.author.userId === ctx.actor.userId;
  if (!mine && !(allowAdmin && ctx.actor.role === 'admin')) return err('FORBIDDEN');
  if (doc.status === 'cancelled') return err('CONFLICT', 'ledger.statusChanged', { meta: { status: doc.status } });
  if (!NOT_ACCEPTED.includes(doc.status)) return err('FORBIDDEN', 'purchasing.err.alreadyReceived');
  return ok(doc);
}

/** Исправление автором до приёмки: новая версия; итог сошёлся — тревога «итого по чеку» закрывается сама. */
export async function correctPurchase(ctx: Ctx, input: { documentId: Id; purchase: PurchaseInput; reason: string | null }): Promise<Result<{ revision: number }>> {
  const ids = docSchema.safeParse(input);
  if (!ids.success) return validationError(ids.error);
  const prep = await prepare(ctx, input.purchase);
  if (!prep.ok) return prep;
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 500) || null : null;
  return catchFailure(() => withTx(async (tx) => {
    const own = await lockOwn(tx, ctx, ids.data.documentId, false);
    if (!own.ok) return own;
    if (!(await photosOwned(tx, ctx, prep.data.p.photos.map((ph) => ph.fileId)))) return invalid(PHOTO_NOT_YOURS);
    const before = await readAllocation(tx, own.data.id);
    const p = { ...prep.data.p, kind: own.data.kind as ParsedPurchase['kind'] };
    const tasks = await tasksFor(tx, p, before);
    if (!tasks.ok) return tasks;
    const w = await warningsIn(tx, ctx, { ...prep.data, p }, tasks.data.byId, own.data.id);
    if (w.blocking.length > 0) return invalid(blockingFields(w), { warnings: w });
    const after = allocate(p.lines, prep.data.baseQtys, tasks.data);
    const { revision } = await reviseDocument(tx, ctx, { documentId: own.data.id, lines: lineInputs({ ...prep.data, p }), reason, patch: header(p, w),
      eventData: { taskAllocation: after } });
    await applyAllocation(tx, ctx, { rows: tasks.data.rows, before, after, documentId: own.data.id, reopenReason: `закупка № ${own.data.number} исправлена` });
    if (w.total?.matches || !w.total) await autoClose(tx, { dedupeKey: `receipt_total_mismatch:${own.data.id}`, reasonKey: 'purchasing.alert.totalFixed', at: ctx.now });
    await raiseAlerts(tx, ctx, { documentId: own.data.id, p, w: { ...w, duplicate: null }, products: prep.data.products });
    return ok({ revision });
  }));
}

/** Отмена до приёмки: автор или админ, с причиной; тревога «дубль» закрывается сама. */
export async function cancelPurchase(ctx: Ctx, input: { documentId: Id; reason: string }): Promise<Result<void>> {
  if (!can(ctx.actor, 'purchase.create')) return err('FORBIDDEN');
  const parsed = docSchema.extend({ reason: z.string().trim().min(1, 'errors.field.required').max(500) }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const own = await lockOwn(tx, ctx, parsed.data.documentId, true);
    if (!own.ok) return own;
    await cancelPurchaseInTx(tx, ctx, own.data, parsed.data.reason);
    await autoClose(tx, { dedupeKey: `purchase_duplicate:${own.data.id}`, reasonKey: own.data.author.userId === ctx.actor.userId ? 'purchasing.alert.cancelledByAuthor' : 'purchasing.alert.cancelledByAdmin', at: ctx.now });
    return ok(undefined);
  }));
}

/** Внутренняя: отмена закупки, уже заблокированной вызывающим (lockDocument), — задачам возвращается её раскладка (D05). */
export async function cancelPurchaseInTx(tx: Tx, ctx: Ctx, doc: { id: Id; number: number }, reason: string): Promise<void> {
  const before = await readAllocation(tx, doc.id);
  const rows = await lockTasks(tx, [...new Set(before.map((a) => a.taskId))]);
  await cancelDocument(tx, ctx, { documentId: doc.id, reason });
  await applyAllocation(tx, ctx, { rows, before, after: [], documentId: doc.id, reopenReason: `закупка № ${doc.number} отменена` });
}
