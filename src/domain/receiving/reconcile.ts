// Сверка (§9): заказано / ожидалось / пришло / разница, допуск, цена, расхождение, статус входящего, тревога.
import { and, desc, eq, ne } from 'drizzle-orm';
import { discrepancies, discrepancyLines } from '@/db/schema';
import { autoClose, notify, raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog/settings';
import { fail, transition } from '@/domain/ledger';
import { seesMoney } from '@/domain/ledger/access';
import { can } from '@/domain/identity/permissions';
import { recordEntityEvent, type Tx } from '@/domain/platform';
import type { Ctx, DocStatus, Id, Money } from '@/domain/platform/types';
import { getLinePrice, getValuationPrice } from '@/domain/purchasing/prices';
import { syncReceiptShortfall } from '@/domain/purchasing/shortfall';
import {
  AWAITING, currentLines, docRow, type DocRow, latestInvoice, type Invoice, type LineRow, needsInvoice, partyOf, productsByIds,
  type ProductInfo, recountKey,
} from './queries';
import { isWithinTolerance, roundQty, type ToleranceThresholds } from './tolerance';
import type { Comparison, ComparisonLine, ComparisonLineFull, ComparisonStatus } from './types';
import { latestReasons } from './reasonsRead';
import { isRecountWindowOpen } from './window';

export type ReconcileMode = 'confirm' | 'invoice' | 'recount' | 'correction';
type State = { incoming: DocRow; receipt: DocRow; incomingLines: LineRow[]; receiptLines: LineRow[]; invoice: Invoice | null; products: Map<Id, ProductInfo> };
type Line = ComparisonLineFull & { price: Money | null };
type DiscRow = typeof discrepancies.$inferSelect;

const sum = (values: number[]) => values.reduce((s, v) => s + v, 0);
const diverged = (l: Pick<ComparisonLineFull, 'diff' | 'diffPieces'>) => l.diff !== 0 || Boolean(l.diffPieces);

export async function loadState(tx: Tx, receipt: DocRow): Promise<State> {
  if (receipt.type !== 'receipt' || !receipt.sourceDocumentId) fail('NOT_FOUND');
  const incoming = await docRow(tx, receipt.sourceDocumentId);
  if (!incoming) fail('NOT_FOUND');
  const incomingLines = await currentLines(tx, incoming);
  const receiptLines = await currentLines(tx, receipt);
  const invoice = await latestInvoice(tx, receipt.id);
  const products = await productsByIds(tx, [...incomingLines, ...receiptLines].map((l) => l.productId).concat(invoice?.lines.map((l) => l.productId) ?? []));
  return { incoming, receipt, incomingLines, receiptLines, invoice, products };
}

function orderedOf(s: State, inc: LineRow[], incQty: number): number | null {
  if (s.incoming.kind === 'supplier_order') return incQty;
  if (s.incoming.kind === 'unplanned' || !inc.some((l) => l.orderedQty !== null)) return null;
  return roundQty(sum(inc.map((l) => Number(l.orderedQty ?? 0))));
}

/** Строки сравнения по товарам: база сверки — по виду входящего (таблица §9). */
export function compareLines(s: State, t: ToleranceThresholds): Omit<Line, 'price' | 'value'>[] {
  const byInvoice = needsInvoice(s.incoming);
  const source = s.incoming.type === 'purchase' ? 'supplier' : 'internal';
  const order = [...new Set([...s.incomingLines.map((l) => l.productId), ...(s.invoice?.lines.map((l) => l.productId) ?? []), ...s.receiptLines.map((l) => l.productId)])];
  return order.map((productId) => {
    const p = s.products.get(productId)!;
    const inc = s.incomingLines.filter((l) => l.productId === productId);
    const got = s.receiptLines.filter((l) => l.productId === productId);
    const incQty = roundQty(sum(inc.map((l) => Number(l.qty))));
    const expected = byInvoice ? roundQty(sum((s.invoice?.lines ?? []).filter((l) => l.productId === productId).map((l) => l.invoiceQty))) : incQty;
    const received = roundQty(sum(got.map((l) => Number(l.qty))));
    const expectedPieces = p.hasPieces && s.incoming.kind !== 'unplanned' && inc.some((l) => l.pieces !== null) ? sum(inc.map((l) => l.pieces ?? 0)) : null;
    const receivedPieces = p.hasPieces ? sum(got.map((l) => l.pieces ?? 0)) : null;
    const diffPieces = expectedPieces === null || receivedPieces === null ? null : receivedPieces - expectedPieces;
    return { productId, productName: p.name, unit: p.baseUnit, ordered: orderedOf(s, inc, incQty), expected, received, diff: roundQty(received - expected),
      expectedPieces, receivedPieces, diffPieces, withinTolerance: isWithinTolerance({ product: p, source, thresholds: t, expected, received, diffPieces }) };
  });
}

export function statusOf(lines: Pick<ComparisonLineFull, 'diff' | 'diffPieces' | 'withinTolerance'>[]): ComparisonStatus {
  if (lines.some((l) => !l.withinTolerance)) return 'discrepancy';
  return lines.some(diverged) ? 'within_tolerance' : 'match';
}

/** Цена для суммы (§9): закупка — по накладной (нет — цена строки), отгрузка — цена оценки на момент записи. */
async function priceFor(tx: Tx, s: State, productId: Id, at: Date): Promise<Money | null> {
  if (s.incoming.type !== 'purchase') return getValuationPrice(tx, { productId, at });
  const inv = (s.invoice?.lines ?? []).filter((l) => l.productId === productId && l.invoicePrice !== null);
  const qty = sum(inv.map((l) => l.invoiceQty));
  if (needsInvoice(s.incoming) && inv.length > 0) {
    return qty > 0 ? Math.round(sum(inv.map((l) => l.invoiceQty * l.invoicePrice!)) / qty) : inv[0].invoicePrice;
  }
  return (await getLinePrice(tx, { incomingDocumentId: s.incoming.id, productId })) ?? getValuationPrice(tx, { productId, at });
}

async function priced(tx: Tx, s: State, lines: Omit<Line, 'price' | 'value'>[], at: Date): Promise<Line[]> {
  const out: Line[] = [];
  for (const l of lines) {
    const price = diverged(l) ? await priceFor(tx, s, l.productId, at) : null;
    out.push({ ...l, price, value: price === null ? (diverged(l) ? null : 0) : Math.round(l.diff * price) });
  }
  return out;
}

const totals = (lines: Pick<Line, 'value'>[]) => ({
  shortage: sum(lines.map((l) => (l.value !== null && l.value < 0 ? -l.value : 0))),
  surplus: sum(lines.map((l) => (l.value !== null && l.value > 0 ? l.value : 0))),
});

async function activeDiscrepancies(tx: Tx, receiptId: Id): Promise<DiscRow[]> {
  return tx.select().from(discrepancies).where(and(eq(discrepancies.receiptId, receiptId), ne(discrepancies.status, 'superseded')))
    .orderBy(desc(discrepancies.createdAt));
}

async function writeDiscrepancy(tx: Tx, ctx: Ctx, s: State, lines: Line[], status: ComparisonStatus, recountMatched: boolean): Promise<Id> {
  const open = status === 'discrepancy';
  const t = totals(lines);
  const [row] = await tx.insert(discrepancies).values({ source: 'receipt', receiptId: s.receipt.id, incomingDocumentId: s.incoming.id,
    locationId: s.receipt.locationId, status: open ? 'open' : 'resolved', resolution: open ? null : recountMatched ? 'matched_after_recount' : 'within_tolerance',
    resolvedAt: open ? null : ctx.now, shortageValue: t.shortage, surplusValue: t.surplus, isBlind: s.receipt.isBlind !== false, createdAt: ctx.now,
  }).returning({ id: discrepancies.id });
  const rows = lines.filter(diverged).map((l) => ({ discrepancyId: row.id, productId: l.productId, orderedQty: l.ordered, expectedQty: l.expected,
    receivedQty: l.received, diffQty: l.diff, diffPieces: l.diffPieces, withinTolerance: l.withinTolerance, pricePerUnit: l.price, value: l.value }));
  if (rows.length > 0) await tx.insert(discrepancyLines).values(rows);
  await recordEntityEvent(tx, ctx, { entity: 'discrepancy', entityId: row.id, kind: 'created', toStatus: open ? 'open' : 'resolved',
    data: { receiptId: s.receipt.id, recount: recountMatched } });
  return row.id;
}

async function supersede(tx: Tx, ctx: Ctx, old: DiscRow, newId: Id | null, reasonKey: string): Promise<void> {
  await tx.update(discrepancies).set({ status: 'superseded', supersededBy: newId }).where(eq(discrepancies.id, old.id));
  await recordEntityEvent(tx, ctx, { entity: 'discrepancy', entityId: old.id, kind: 'superseded', fromStatus: old.status, toStatus: 'superseded',
    data: { by: newId } });
  if (old.status === 'open') await autoClose(tx, { dedupeKey: `receipt_discrepancy:${old.id}`, reasonKey, at: ctx.now });
}

async function setIncomingStatus(tx: Tx, ctx: Ctx, incoming: DocRow, to: DocStatus, receiptId: Id): Promise<void> {
  if (incoming.status === to) return;
  await transition(tx, ctx, { documentId: incoming.id, from: [incoming.status], to, event: AWAITING.includes(incoming.status) ? 'received' : 'reconciled',
    data: { receiptId } });
}

async function raiseAlert(tx: Tx, ctx: Ctx, s: State, lines: Line[], discrepancyId: Id, attempt: number): Promise<void> {
  const out = lines.filter((l) => !l.withinTolerance);
  const one = out.length === 1 ? out[0] : null;
  const t = totals(lines);
  await raise(tx, { type: 'receipt_discrepancy', dedupeKey: `receipt_discrepancy:${discrepancyId}`, at: ctx.now, locationId: s.receipt.locationId,
    documentId: s.incoming.id, productId: one?.productId ?? null, responsibleUserId: s.incoming.authorUserId,
    data: { from: (await partyOf(tx, s.incoming))?.name ?? '', outLines: out.length, ...(one ? { diff: one.diff, unit: one.unit, diffPieces: one.diffPieces } : {}),
      shortageValue: t.shortage, surplusValue: t.surplus, surplusLines: lines.filter((l) => l.diff > 0 || (l.diffPieces ?? 0) > 0).length, attempt,
      ...(s.receipt.isBlind === false ? { notBlind: true } : {}) } });
  await notify(tx, { to: { userIds: [s.incoming.authorUserId] }, kind: 'discrepancy_on_mine',
    payload: { documentId: s.incoming.id, type: s.incoming.type, number: s.incoming.number }, at: ctx.now });
}

/** Внутренняя: сверка приёмки — новое расхождение вместо прежнего, статус входящего, тревога. Права проверила команда. */
export async function reconcile(tx: Tx, ctx: Ctx, args: { receipt: DocRow; mode: ReconcileMode }): Promise<Comparison> {
  const s = await loadState(tx, args.receipt);
  const settings = await getSettings();
  const lines = await priced(tx, s, compareLines(s, settings.thresholds), ctx.now);
  const status = statusOf(lines);
  const previous = await activeDiscrepancies(tx, s.receipt.id);
  const recountMatched = args.mode === 'recount' && previous.some((d) => d.status === 'open') && status !== 'discrepancy';
  const discrepancyId = status !== 'match' || recountMatched ? await writeDiscrepancy(tx, ctx, s, lines, status, recountMatched) : null;
  const reasonKey = status === 'discrepancy' ? 'receiving.alert.superseded'
    : args.mode === 'recount' ? 'receiving.alert.matchedAfterRecount' : 'receiving.alert.fixedByCorrection';
  for (const old of previous) await supersede(tx, ctx, old, discrepancyId, reasonKey);
  await setIncomingStatus(tx, ctx, s.incoming, status === 'discrepancy' ? 'received_with_discrepancy' : 'received', s.receipt.id);
  if (status === 'discrepancy' && discrepancyId) await raiseAlert(tx, ctx, s, lines, discrepancyId, args.mode === 'recount' ? 2 : 1);
  // R29: недостача закупки — в «осталось купить» задач (только разница; пересчёт в окне её поправит, а не задвоит).
  if (s.incoming.type === 'purchase') {
    await syncReceiptShortfall(tx, ctx, { incomingDocumentId: s.incoming.id, receivedByProduct: new Map(lines.map((l) => [l.productId, l.received])) });
  }
  return present(tx, ctx, s, lines, status, discrepancyId, totals(lines), settings.timezone, status === 'discrepancy');
}

/**
 * D06: до пересчёта принимающая сторона не видит, сколько ожидалось, — иначе пересчёт перестаёт быть слепым. Админ и автор входящего видят всё.
 * Одно правило маски: по нему режутся строки сравнения и решается, нужны ли причины тому, кто решает расхождение (R31.1).
 */
export const isMaskedFor = (ctx: Ctx, incoming: Pick<DocRow, 'authorUserId'>, recountPending: boolean) =>
  recountPending && ctx.actor.role !== 'admin' && ctx.actor.userId !== incoming.authorUserId;

async function present(tx: Tx, ctx: Ctx, s: State, lines: Omit<Line, 'price'>[], status: ComparisonStatus, discrepancyId: Id | null,
  t: { shortage: Money; surplus: Money }, timezone: string, open: boolean): Promise<Comparison> {
  const money = seesMoney(ctx.actor);
  const recounted = (await recountKey(tx, s.receipt.id)) !== null;
  const recountPending = isRecountWindowOpen({ receipt: s.receipt, discrepancy: status === 'discrepancy', recounted, now: ctx.now, timeZone: timezone });
  const masked = isMaskedFor(ctx, s.incoming, recountPending);
  return { receiptId: s.receipt.id, incomingDocumentId: s.incoming.id, incomingNumber: s.incoming.number, status,
    lines: lines.map((l) => (masked && !l.withinTolerance ? maskedLine(l) : visibleLine(l, money))),
    shortageValue: money ? t.shortage : null, surplusValue: money ? t.surplus : null,
    canRecount: recountPending && ctx.actor.role !== 'purchaser', recounted, discrepancyId, masked,
    isBlind: s.receipt.isBlind !== false,
    // R31: причины — после сравнения и не по строкам под маской (ADR 0004); ставит точка приёмки или учредитель.
    reasons: masked ? null : await latestReasons(tx, s.receipt.id),
    canSetReasons: open && status === 'discrepancy' && !masked && can(ctx.actor, 'receipt.confirm', { locationId: s.receipt.locationId }) };
}

function visibleLine(l: Omit<Line, 'price'>, money: boolean): ComparisonLine {
  return { productId: l.productId, productName: l.productName, unit: l.unit, ordered: l.ordered, expected: l.expected, received: l.received,
    diff: l.diff, expectedPieces: l.expectedPieces, receivedPieces: l.receivedPieces, diffPieces: l.diffPieces, withinTolerance: l.withinTolerance,
    value: money ? l.value : null };
}

/** Строка вне допуска до пересчёта: только что пришло и что она расходится. */
function maskedLine(l: Omit<Line, 'price'>): ComparisonLine {
  return { productId: l.productId, productName: l.productName, unit: l.unit, ordered: null, expected: null, received: l.received, diff: null,
    expectedPieces: null, receivedPieces: l.receivedPieces, diffPieces: null, withinTolerance: false, value: null };
}

/** Сравнение уже записанной приёмки: количества — из документов, суммы — из строк расхождения (цена зафиксирована при записи). */
export async function comparisonOf(tx: Tx, ctx: Ctx, receipt: DocRow): Promise<Comparison> {
  const s = await loadState(tx, receipt);
  const settings = await getSettings();
  const lines = compareLines(s, settings.thresholds);
  const [disc] = await activeDiscrepancies(tx, receipt.id);
  const stored = disc ? await tx.select().from(discrepancyLines).where(eq(discrepancyLines.discrepancyId, disc.id)) : [];
  const valueOf = new Map(stored.map((l) => [l.productId, l.value === null ? null : Number(l.value)]));
  const withValues = lines.map((l) => ({ ...l, value: diverged(l) ? (valueOf.get(l.productId) ?? null) : 0 }));
  const t = disc ? { shortage: Number(disc.shortageValue ?? 0), surplus: Number(disc.surplusValue ?? 0) } : { shortage: 0, surplus: 0 };
  return present(tx, ctx, s, withValues, statusOf(lines), disc?.id ?? null, t, settings.timezone, disc?.status === 'open');
}

export { currentLines };
