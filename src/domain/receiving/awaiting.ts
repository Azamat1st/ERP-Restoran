// «Ждут приёмки» и слепой лист (§9, §13): без количеств и цен входящего.
import { dayEndSql } from '@/domain/platform/businessDaySql';
import { promisedDateSql } from '@/domain/purchasing/delaySql';
import { and, asc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { documents, locations, suppliers } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger';
import { err, ok, validationError, withTx, type Result } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { awaitingReceiptWhere } from '@/domain/reports/awaiting';
import { z } from 'zod';
import { alreadyReceived, AWAITING, canReceive, currentLines, mustDoc, needsInvoice, partyOf, productsByIds } from './queries';
import type { AwaitingItem, BlindSheet } from './types';

const MS_PER_HOUR = 3_600_000;
const toDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));

/** Срок приёмки (§9): явный dueAt; заказ поставщику — конец действующей обещанной даты (с переносами, R27) по поясу бизнеса; иначе отправлено + N часов. */
export function dueSql(timezone: string, hours: number): SQL<Date> {
  return sql<Date>`CASE WHEN ${documents.dueAt} IS NOT NULL THEN ${documents.dueAt}
    WHEN ${documents.kind} = 'supplier_order' AND ${documents.deliveryDate} IS NOT NULL
      THEN ${dayEndSql(sql`(${promisedDateSql(sql`${documents.id}`)})::date`, timezone)}
    ELSE ${documents.createdAt} + make_interval(hours => ${hours}::int) END`;
}

const lineCountSql = sql<number>`(SELECT count(*)::int FROM document_lines dl WHERE dl.document_id = ${documents.id} AND dl.revision = ${documents.currentRevision})`;
const incomingColumns = { id: documents.id, type: documents.type, kind: documents.kind, number: documents.number, createdAt: documents.createdAt,
  lineCount: lineCountSql, supplierName: suppliers.name, fromName: locations.name };

function party(r: { type: string; supplierName: string | null; fromName: string | null }): AwaitingItem['from'] {
  if (r.type === 'purchase') return r.supplierName ? { kind: 'supplier', name: r.supplierName } : null;
  return r.fromName ? { kind: 'location', name: r.fromName } : null;
}

/** Входящие в точку ctx: «посчитать» и «внесите накладную»; количеств нет. */
export async function listAwaitingReceipt(ctx: Ctx): Promise<Result<AwaitingItem[]>> {
  const loc = ctx.actingLocationId;
  if (!loc || !can(ctx.actor, 'receipt.confirm', { locationId: loc })) return err('FORBIDDEN');
  const s = await getSettings();
  const hours = s.thresholds.receiveDeadlineHours;
  return withTx(async (tx) => {
    const base = () => tx.select({ ...incomingColumns, due: dueSql(s.timezone, hours) }).from(documents)
      .leftJoin(suppliers, eq(suppliers.id, documents.supplierId)).leftJoin(locations, eq(locations.id, documents.fromLocationId));
    const counting = await base().where(awaitingReceiptWhere(loc)).orderBy(asc(documents.createdAt));
    const invoices = await tx.select({ id: documents.id, sourceId: documents.sourceDocumentId, createdAt: documents.createdAt }).from(documents)
      .where(and(eq(documents.type, 'receipt'), eq(documents.status, 'awaiting_invoice'), eq(documents.locationId, loc)));
    const sources = invoices.length ? await base().where(inArray(documents.id, invoices.map((r) => r.sourceId!))) : [];
    const item = (r: (typeof counting)[number], due: Date, stage: AwaitingItem['stage'], receiptId: Id | null): AwaitingItem => ({
      documentId: r.id, type: r.type as AwaitingItem['type'], kind: r.kind, number: r.number, from: party(r), sentAt: r.createdAt.toISOString(),
      dueAt: due.toISOString(), overdue: due.getTime() < ctx.now.getTime(), lineCount: Number(r.lineCount), stage, receiptId });
    return ok([
      ...counting.map((r) => item(r, toDate(r.due), 'count', null)),
      ...invoices.flatMap((inv) => {
        const src = sources.find((r) => r.id === inv.sourceId);
        return src ? [item(src, new Date(inv.createdAt.getTime() + hours * MS_PER_HOUR), 'invoice', inv.id)] : [];
      }),
    ]);
  });
}

/** Слепой лист: только названия, единицы, упаковки и «штуки и вес». */
export async function getBlindSheet(ctx: Ctx, input: { documentId: Id }): Promise<Result<BlindSheet>> {
  const parsed = z.object({ documentId: z.uuid('errors.field.invalid') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const doc = await mustDoc(tx, parsed.data.documentId);
    if (doc.type !== 'purchase' && doc.type !== 'transfer') fail('NOT_FOUND');
    if (!canReceive(ctx, doc)) return err('FORBIDDEN');
    if (!AWAITING.includes(doc.status)) await alreadyReceived(tx, doc);
    const lines = await currentLines(tx, doc);
    const products = await productsByIds(tx, lines.map((l) => l.productId));
    return ok({ documentId: doc.id, number: doc.number, type: doc.type, kind: doc.kind, from: await partyOf(tx, doc), needsInvoice: needsInvoice(doc),
      lines: lines.map((l) => {
        const p = products.get(l.productId)!;
        return { lineId: l.id, productId: p.id, productName: p.name, unit: p.baseUnit, hasPieces: p.hasPieces, packUnits: p.packUnits };
      }) });
  }));
}
