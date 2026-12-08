// Пересчёт принимающим (история 50), исправление приёмки админом и пересчёт сверки после исправления входящего (§7).
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { receiptInvoices } from '@/db/schema';
import { recordSupplierInvoice } from '@/domain/payables/debts/internal';
import { getSettings } from '@/domain/catalog/settings';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail, lockDocument, reviseDocument } from '@/domain/ledger';
import { ok, validationError, withTx, type Result, type Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { ensureMinStockTask } from '@/domain/purchasing/minStock';
import { correctionReplay, STALE_REVISION } from './correctionKey';
import { buildLines } from './lines';
import { canReceive, currentLines, type DocRow, latestReceiptFor, localDate, mustDoc, productsByIds, recountKey, toLineInput } from './queries';
import { comparisonOf, compareLines, loadState, reconcile } from './reconcile';
import { keySchema, qtyFields, receiptLineSchema, uuid } from './schemas';
import type { Comparison, ReceiptLineInput, RecountLineInput } from './types';

const recountSchema = z.object({ idempotencyKey: keySchema, receiptId: uuid, lines: z.array(z.object(qtyFields)).min(1).max(200) });
const correctSchema = z.object({ idempotencyKey: keySchema, receiptId: uuid, expectedRevision: z.number().int().min(1),
  lines: z.array(receiptLineSchema).min(1).max(200), reason: z.string().trim().min(1, 'errors.field.required').max(500),
  /** Новая сумма накладной (копейки); без неё накладная и долг по ней не трогаются. */
  invoiceTotal: z.number().int().min(0).max(1e13).optional(),
  /** Разрешение учредителя на правку закрытого месяца; проверяет ledger. */
  closedEditId: uuid.nullish() });

/** Входящий и приёмка под блокировкой: сначала входящий, потом приёмка (порядок блокировок ledger). */
async function lockReceipt(tx: Tx, receiptId: Id): Promise<{ receipt: DocRow; incoming: DocRow }> {
  const first = await mustDoc(tx, receiptId);
  if (first.type !== 'receipt' || !first.sourceDocumentId) fail('NOT_FOUND');
  await lockDocument(tx, first.sourceDocumentId);
  await lockDocument(tx, receiptId);
  return { receipt: await mustDoc(tx, receiptId), incoming: await mustDoc(tx, first.sourceDocumentId) };
}

/**
 * Пересчёт и исправление могут уменьшить принятое, а с ним остаток точки — как любая запись, уменьшающая остаток (история 76).
 * Зовётся после сверки: задача, которую вернула в работу недостача, к этому времени уже открыта, и второй на товар и точку не будет.
 */
async function ensureMinStock(tx: Tx, ctx: Ctx, locationId: Id, productIds: Id[]): Promise<void> {
  for (const productId of new Set(productIds)) await ensureMinStockTask(tx, ctx, { productId, locationId });
}

/** Команда принимающего: один раз, в тот же день, только строки вне допуска — новая версия приёмки с движениями разницы. */
export async function recount(ctx: Ctx, input: { idempotencyKey: string; receiptId: Id; lines: RecountLineInput[] }): Promise<Result<{ comparison: Comparison }>> {
  const parsed = recountSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const p = parsed.data;
  const settings = await getSettings();
  return catchFailure(() => withTx(async (tx) => {
    const { receipt, incoming } = await lockReceipt(tx, p.receiptId);
    if (!canReceive(ctx, incoming, receipt.locationId)) fail('FORBIDDEN');
    const done = await recountKey(tx, receipt.id);
    if (done === p.idempotencyKey) return { ok: true as const, data: { comparison: await comparisonOf(tx, ctx, receipt) }, replayed: true };
    if (done !== null) fail('CONFLICT', 'receiving.err.alreadyRecounted');
    if (receipt.status !== 'done') fail('CONFLICT', 'receiving.err.invoiceFirst', { status: receipt.status });
    if (localDate(receipt.createdAt, settings.timezone) !== localDate(ctx.now, settings.timezone)) fail('CONFLICT', 'receiving.err.recountDayPassed');
    const out = new Set(compareLines(await loadState(tx, receipt), settings.thresholds).filter((l) => !l.withinTolerance).map((l) => l.productId));
    if (out.size === 0) fail('CONFLICT', 'receiving.err.nothingToRecount');
    const given = p.lines.map((l) => l.productId);
    if (given.length !== out.size || new Set(given).size !== given.length || given.some((id) => !out.has(id))) {
      fail('VALIDATION', 'errors.validation', { fields: { lines: 'receiving.err.recountOnlyOut' } });
    }
    const fresh = buildLines(await productsByIds(tx, given), p.lines);
    const kept = (await currentLines(tx, receipt)).filter((l) => !out.has(l.productId)).map(toLineInput);
    await reviseDocument(tx, ctx, { documentId: receipt.id, lines: [...kept, ...fresh], reason: null,
      eventData: { recount: true, recountKey: p.idempotencyKey } });
    const comparison = await reconcile(tx, ctx, { receipt: await mustDoc(tx, receipt.id), mode: 'recount' });
    await ensureMinStock(tx, ctx, receipt.locationId, given);
    return ok({ comparison });
  }));
}

/** Новая сумма накладной: новая запись накладной (журнал только на вставку) и поправка долга поставщику на разницу с прежней суммой. */
async function correctInvoiceTotal(tx: Tx, ctx: Ctx, args: { receiptId: Id; revision: number; invoiceTotal: number }): Promise<void> {
  const [last] = await tx.select().from(receiptInvoices).where(eq(receiptInvoices.receiptId, args.receiptId)).orderBy(desc(receiptInvoices.revision)).limit(1);
  if (!last) fail('CONFLICT', 'receiving.err.invoiceFirst', { status: 'no_invoice' });
  await tx.insert(receiptInvoices).values({ receiptId: args.receiptId, revision: args.revision, invoiceNumber: last.invoiceNumber, invoiceTotal: args.invoiceTotal,
    createdBy: ctx.actor.userId, createdAt: ctx.now });
  await recordSupplierInvoice(tx, ctx, { receiptId: args.receiptId, invoiceTotal: args.invoiceTotal, invoiceNumber: last.invoiceNumber, revision: args.revision });
}

/**
 * Команда админа: исправление приёмки с причиной; прежнее расхождение superseded, сверка заново.
 * expectedRevision — версия, на которой открыта форма (иначе CONFLICT «обновите страницу»); тот же ключ — прежний ответ (replayed).
 */
export async function correctReceipt(ctx: Ctx, input: { idempotencyKey: string; receiptId: Id; expectedRevision: number; lines: ReceiptLineInput[];
  reason: string; invoiceTotal?: number; closedEditId?: Id | null }): Promise<Result<{ comparison: Comparison }>> {
  if (ctx.actor.role !== 'admin' || !can(ctx.actor, 'document.admin_fix')) return { ok: false, error: { code: 'FORBIDDEN', messageKey: 'errors.forbidden' } };
  const parsed = correctSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const p = parsed.data as typeof parsed.data & { lines: ReceiptLineInput[] };
  return catchFailure(() => withTx(async (tx) => {
    const { receipt } = await lockReceipt(tx, p.receiptId);
    if (await correctionReplay(tx, ctx, receipt.id, p.idempotencyKey)) {
      return { ok: true as const, data: { comparison: await comparisonOf(tx, ctx, receipt) }, replayed: true };
    }
    if (receipt.status !== 'done') fail('CONFLICT', 'receiving.err.invoiceFirst', { status: receipt.status });
    if (receipt.currentRevision !== p.expectedRevision) fail('CONFLICT', STALE_REVISION, { revision: receipt.currentRevision });
    const lines = buildLines(await productsByIds(tx, p.lines.map((l) => l.productId)), p.lines);
    const before = await currentLines(tx, receipt);
    await reviseDocument(tx, ctx, { documentId: receipt.id, lines, reason: p.reason, eventData: { correctionKey: p.idempotencyKey }, closedEditId: p.closedEditId });
    if (p.invoiceTotal !== undefined) await correctInvoiceTotal(tx, ctx, { receiptId: receipt.id, revision: receipt.currentRevision + 1, invoiceTotal: p.invoiceTotal });
    const comparison = await reconcile(tx, ctx, { receipt: await mustDoc(tx, receipt.id), mode: 'correction' });
    await ensureMinStock(tx, ctx, receipt.locationId, [...before, ...lines].map((l) => l.productId));
    return ok({ comparison });
  }));
}

/** Внутренняя: после исправления закупки или отгрузки — сверка последней приёмки заново (если накладная уже внесена). */
export async function recomputeForIncoming(tx: Tx, ctx: Ctx, args: { incomingDocumentId: Id }): Promise<void> {
  const receipt = await latestReceiptFor(tx, args.incomingDocumentId);
  if (!receipt || receipt.status !== 'done') return;
  await reconcile(tx, ctx, { receipt, mode: 'correction' });
}
