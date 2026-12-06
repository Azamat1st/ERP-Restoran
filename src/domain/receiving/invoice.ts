// Шаг «Накладная» (§9): номер и фото обязательны, количества и цены по бумаге; цена выше заказа, недопоставка, сверка.
import { z } from 'zod';
import { receiptInvoiceLines, receiptInvoices } from '@/db/schema';
import { autoClose, notify, raise } from '@/domain/alerts';
import { recordSupplierInvoice } from '@/domain/payables/debts/internal';
import { catchFailure, fail, lockDocument, reviseDocument, transition } from '@/domain/ledger';
import { ok, validationError, withTx, type Result, type Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { canReceive, currentLines, docPhotos, type DocRow, type LineRow, mustDoc, ownPhotos, partyOf, productsByIds, toLineInput } from './queries';
import { reconcile } from './reconcile';
import { photoIdsSchema, uuid } from './schemas';
import { roundQty } from './tolerance';
import type { Comparison, InvoiceLineInput, InvoiceSheet } from './types';

const PERCENT = 100;
const invoiceSchema = z.object({ receiptId: uuid, invoiceNumber: z.string().trim().min(1, 'errors.field.required').max(100),
  photoIds: photoIdsSchema.min(1, 'receiving.err.invoicePhotoRequired'),
  lines: z.array(z.object({ productId: uuid, incomingLineId: uuid.nullable(), invoiceQty: z.number().finite().min(0).max(1_000_000),
    invoicePrice: z.number().int().min(0).max(1e12).nullable() })).min(1).max(200),
  invoiceTotal: z.number().int().min(0).max(1e13).nullable() });

/** Приёмка, ждущая накладную, и её входящий — под блокировкой (сначала входящий, потом приёмка). */
async function lockPair(tx: Tx, ctx: Ctx, receiptId: Id): Promise<{ receipt: DocRow; incoming: DocRow }> {
  const first = await mustDoc(tx, receiptId);
  if (first.type !== 'receipt' || !first.sourceDocumentId) fail('NOT_FOUND');
  await lockDocument(tx, first.sourceDocumentId);
  await lockDocument(tx, receiptId);
  const incoming = await mustDoc(tx, first.sourceDocumentId);
  const receipt = await mustDoc(tx, receiptId);
  if (!canReceive(ctx, incoming, receipt.locationId)) fail('FORBIDDEN');
  return { receipt, incoming };
}

const sumBy = (lines: { productId: Id; qty: number }[]) =>
  lines.reduce((m, l) => m.set(l.productId, roundQty((m.get(l.productId) ?? 0) + l.qty)), new Map<Id, number>());

/** Цена в накладной выше согласованной → price_growth «выше заказа»; накладная меньше заказа → уведомление закупщику. */
async function checkAgainstOrder(tx: Tx, ctx: Ctx, incoming: DocRow, orderLines: LineRow[], lines: InvoiceLineInput[]): Promise<void> {
  const agreed = new Map(orderLines.filter((l) => l.pricePerUnit !== null).map((l) => [l.productId, Number(l.pricePerUnit)]));
  const products = await productsByIds(tx, lines.map((l) => l.productId));
  const higher = lines.filter((l) => l.invoicePrice !== null && agreed.has(l.productId) && l.invoicePrice > agreed.get(l.productId)!);
  if (higher.length > 0) {
    const h = higher[0];
    const was = agreed.get(h.productId)!;
    await raise(tx, { type: 'price_growth', dedupeKey: `price_growth:invoice:${incoming.id}`, at: ctx.now, locationId: incoming.locationId,
      documentId: incoming.id, productId: h.productId, responsibleUserId: incoming.authorUserId,
      data: { product: products.get(h.productId)?.name ?? '', newPrice: h.invoicePrice, lastPrice: was, diff: h.invoicePrice! - was,
        pct: was > 0 ? Math.round(((h.invoicePrice! - was) / was) * PERCENT * 10) / 10 : null, lineCount: higher.length, aboveOrder: true } });
  }
  const ordered = sumBy(orderLines.map((l) => ({ productId: l.productId, qty: Number(l.qty) })));
  const invoiced = sumBy(lines.map((l) => ({ productId: l.productId, qty: l.invoiceQty })));
  const short = [...ordered].filter(([id, qty]) => (invoiced.get(id) ?? 0) < qty)
    .map(([id, qty]) => ({ product: products.get(id)?.name ?? '', unit: products.get(id)?.baseUnit ?? null, ordered: qty, invoice: invoiced.get(id) ?? 0 }));
  if (short.length > 0) {
    await notify(tx, { to: { userIds: [incoming.authorUserId] }, kind: 'short_delivery',
      payload: { documentId: incoming.id, type: incoming.type, number: incoming.number, lines: short }, at: ctx.now });
  }
}

/** Команда принимающего: накладная после подсчёта; дальше — сравнение. */
export async function submitInvoice(ctx: Ctx, input: { receiptId: Id; invoiceNumber: string; photoIds: Id[]; lines: InvoiceLineInput[];
  invoiceTotal: number | null }): Promise<Result<{ comparison: Comparison }>> {
  const parsed = invoiceSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const p = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const { receipt, incoming } = await lockPair(tx, ctx, p.receiptId);
    if (receipt.status !== 'awaiting_invoice') fail('CONFLICT', 'receiving.err.invoiceDone', { status: receipt.status });
    const photos = await ownPhotos(tx, ctx, p.photoIds, 'invoice');
    const [inv] = await tx.insert(receiptInvoices).values({ receiptId: receipt.id, revision: receipt.currentRevision + 1, invoiceNumber: p.invoiceNumber,
      invoiceTotal: p.invoiceTotal, createdBy: ctx.actor.userId, createdAt: ctx.now }).returning({ id: receiptInvoices.id });
    await recordSupplierInvoice(tx, ctx, { receiptId: receipt.id, invoiceTotal: p.invoiceTotal, invoiceNumber: p.invoiceNumber });
    await tx.insert(receiptInvoiceLines).values(p.lines.map((l) => ({ receiptInvoiceId: inv.id, incomingLineId: l.incomingLineId, productId: l.productId,
      invoiceQty: l.invoiceQty, invoicePrice: l.invoicePrice })));
    const kept = (await currentLines(tx, receipt)).map(toLineInput);
    const existing = await docPhotos(tx, receipt.id, receipt.currentRevision);
    await reviseDocument(tx, ctx, { documentId: receipt.id, lines: kept, reason: null, patch: { invoiceNumber: p.invoiceNumber, photos: [...existing, ...photos] },
      eventData: { invoice: true } });
    await transition(tx, ctx, { documentId: receipt.id, from: ['awaiting_invoice'], to: 'done', event: 'invoice' });
    const orderLines = await currentLines(tx, incoming);
    if (incoming.kind === 'unplanned') {
      await reviseDocument(tx, ctx, { documentId: incoming.id, reason: null, patch: { invoiceNumber: p.invoiceNumber, photos },
        lines: p.lines.map((l) => ({ productId: l.productId, qty: l.invoiceQty, pricePerUnit: l.invoicePrice })) });
    } else {
      await checkAgainstOrder(tx, ctx, incoming, orderLines, p.lines);
    }
    await autoClose(tx, { dedupeKey: `not_received:invoice:${receipt.id}`, reasonKey: 'receiving.alert.invoiceDone', at: ctx.now });
    return ok({ comparison: await reconcile(tx, ctx, { receipt: await mustDoc(tx, receipt.id), mode: 'invoice' }) });
  }));
}

/** Лист накладной: заказанное и согласованная цена подсказкой, посчитанное — своё. */
export async function getInvoiceSheet(ctx: Ctx, input: { receiptId: Id }): Promise<Result<InvoiceSheet>> {
  const parsed = z.object({ receiptId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const receipt = await mustDoc(tx, parsed.data.receiptId);
    if (receipt.type !== 'receipt' || !receipt.sourceDocumentId) fail('NOT_FOUND');
    const incoming = await mustDoc(tx, receipt.sourceDocumentId);
    if (!canReceive(ctx, incoming, receipt.locationId)) fail('FORBIDDEN');
    if (receipt.status !== 'awaiting_invoice') fail('CONFLICT', 'receiving.err.invoiceDone', { status: receipt.status });
    const order = incoming.kind === 'unplanned' ? [] : await currentLines(tx, incoming);
    const counted = sumBy((await currentLines(tx, receipt)).map((l) => ({ productId: l.productId, qty: Number(l.qty) })));
    const products = await productsByIds(tx, [...order.map((l) => l.productId), ...counted.keys()]);
    const line = (productId: Id, l: LineRow | null) => {
      const pr = products.get(productId)!;
      return { incomingLineId: l?.id ?? null, productId, productName: pr.name, unit: pr.baseUnit, orderedQty: l ? Number(l.qty) : null,
        agreedPrice: l?.pricePerUnit === null || !l ? null : Number(l.pricePerUnit), receivedQty: counted.get(productId) ?? 0 };
    };
    const extra = [...counted.keys()].filter((id) => !order.some((l) => l.productId === id));
    return ok({ receiptId: receipt.id, incomingDocumentId: incoming.id, number: incoming.number, from: await partyOf(tx, incoming),
      lines: [...order.map((l) => line(l.productId, l)), ...extra.map((id) => line(id, null))] });
  }));
}
