// «Итог / Оплачено / Остаток» закупки (R36, решение 7 части C) и «Требуется сверка» (В8): один фрагмент для журнала и карточки.
import { eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { documents } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { seesMoney } from '@/domain/ledger/access';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money, Result } from '@/domain/platform/types';
import { spentFromAdvanceSql } from '../advances/links';
import { invoiceAmountSql, invoicePaidSql, invoiceStates } from './ledger';

export type PurchasePaymentFigures = { method: 'advance' | 'debt'; total: Money; paid: Money; remaining: Money; needsReconcile: boolean; invoiceEntryId: Id | null };
/** `invoiceDate` — день накладной: раньше него срок оплаты не ставится (`debts.err.dueBeforeInvoice`), лист срока проверяет это и на экране. */
export type PurchasePayment = PurchasePaymentFigures & { invoiceDate: LocalDate | null; dueDate: LocalDate | null; canChangeDue: boolean };

/**
 * Для `LEFT JOIN LATERAL ${purchasePaymentSql(sql`d.id`)} pp ON true`: `method`, `total`, `paid`, `remaining`, `needs_reconcile`, `invoice_entry_id` (накладная текущей ревизии).
 * Долг — накладные-записи закупки по всем ревизиям: итог = Σ (запись + поправки), оплачено = Σ распределений (с претензиями и возвратами), арифметика `invoiceStates`.
 * Подотчёт — потрачено (та же формула, что у выдачи): итог = оплачено, остаток 0. Способ NULL (старые закупки) — пусто.
 * Сверка (В8): долг, и оплачено > 0 и ≠ итогу, или итог сейчас не тот, что был в момент первой оплаты (правка суммы после начала оплаты).
 * Момент первой оплаты — среди платежей, которые сейчас лежат на накладных закупки (чистая сумма распределений > 0): отменённая оплата метку не держит. Алиасы — `pp_`.
 */
export function purchasePaymentSql(docIdExpr: SQL): SQL {
  const invoices = sql`SELECT pp_e.id FROM supplier_debt_entries pp_e WHERE pp_e.kind = 'invoice' AND pp_e.source_kind = 'purchase' AND pp_e.document_id = pp_d.id`;
  return sql`(SELECT pp_d.payment_method AS method,
      CASE pp_d.payment_method WHEN 'debt' THEN pp_i.total WHEN 'advance' THEN pp_s.spent END AS total,
      CASE pp_d.payment_method WHEN 'debt' THEN pp_i.paid WHEN 'advance' THEN pp_s.spent END AS paid,
      CASE pp_d.payment_method WHEN 'debt' THEN pp_i.total - pp_i.paid WHEN 'advance' THEN 0 END AS remaining,
      coalesce(pp_d.payment_method = 'debt' AND ((pp_i.paid > 0 AND pp_i.paid <> pp_i.total) OR (pp_f.at IS NOT NULL AND pp_f.total_then <> pp_i.total)), false) AS needs_reconcile,
      (${invoices} ORDER BY pp_e.revision DESC LIMIT 1) AS invoice_entry_id
    FROM documents pp_d
    CROSS JOIN LATERAL (SELECT coalesce(sum(${invoiceAmountSql('pp_e')}), 0) AS total, coalesce(sum(${invoicePaidSql('pp_e')}), 0) AS paid
      FROM supplier_debt_entries pp_e WHERE pp_e.kind = 'invoice' AND pp_e.source_kind = 'purchase' AND pp_e.document_id = pp_d.id) pp_i
    CROSS JOIN LATERAL (SELECT ${spentFromAdvanceSql(sql`pp_d.id`, 'goods_payment')} AS spent) pp_s
    CROSS JOIN LATERAL (SELECT pp_a.at, (SELECT coalesce(sum(pp_x.amount_delta), 0) FROM supplier_debt_entries pp_x
        WHERE pp_x.created_at <= pp_a.at AND (pp_x.id IN (${invoices}) OR (pp_x.kind = 'correction' AND pp_x.invoice_entry_id IN (${invoices})))) AS total_then
      FROM (SELECT min(pp_al.created_at) AS at FROM debt_allocations pp_al WHERE pp_al.amount > 0 AND pp_al.invoice_entry_id IN (${invoices})
        AND pp_al.payment_entry_id IN (SELECT pp_n.payment_entry_id FROM debt_allocations pp_n WHERE pp_n.invoice_entry_id IN (${invoices})
          GROUP BY pp_n.payment_entry_id HAVING sum(pp_n.amount) > 0)) pp_a) pp_f
    WHERE pp_d.id = ${docIdExpr})`;
}

/** Те же числа для одной закупки (карточка); не закупка или способ не задан — null. */
export async function purchasePaymentOf(tx: Tx, documentId: Id): Promise<PurchasePaymentFigures | null> {
  const res = await tx.execute(sql`SELECT pp.method, pp.total::float8 AS total, pp.paid::float8 AS paid, pp.remaining::float8 AS remaining, pp.needs_reconcile,
      pp.invoice_entry_id::text AS invoice_entry_id
    FROM (SELECT 1) pp_one LEFT JOIN LATERAL ${purchasePaymentSql(sql`${documentId}::uuid`)} pp ON true`);
  const r = (res.rows as Record<string, unknown>[])[0];
  if (!r || (r.method !== 'debt' && r.method !== 'advance')) return null;
  return { method: r.method, total: Number(r.total), paid: Number(r.paid), remaining: Number(r.remaining), needsReconcile: r.needs_reconcile === true,
    invoiceEntryId: (r.invoice_entry_id as Id | null) ?? null };
}

const DOC_ID = z.object({ documentId: z.uuid('errors.field.invalid') });

/**
 * Блок «Оплата» карточки закупки: итог, оплачено, остаток, срок оплаты. Видят те, кто платит поставщикам (учредитель, гл. бухгалтер), и автор;
 * остальным FORBIDDEN. Роль без денег товара получает FORBIDDEN на любой id — до чтения документа, чтобы по ответу не отличить закупку от прочего. «Изменить срок» — по праву `debts.due_date`, пока по накладной есть остаток.
 */
export async function getPurchasePayment(ctx: Ctx, input: { documentId: Id }): Promise<Result<PurchasePayment | null>> {
  const parsed = DOC_ID.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!seesMoney(ctx.actor)) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const [doc] = await tx.select({ type: documents.type, author: documents.authorUserId }).from(documents).where(eq(documents.id, parsed.data.documentId));
    if (!doc || doc.type !== 'purchase') return err('NOT_FOUND');
    if (doc.author !== ctx.actor.userId && !can(ctx.actor, 'debts.pay')) return err('FORBIDDEN');
    const figures = await purchasePaymentOf(tx, parsed.data.documentId);
    if (!figures) return ok(null);
    const [invoice] = figures.invoiceEntryId ? await invoiceStates(tx, sql`e.id = ${figures.invoiceEntryId}::uuid`) : [];
    return ok({ ...figures, invoiceDate: (invoice?.businessDate as LocalDate | undefined) ?? null, dueDate: (invoice?.dueDate as LocalDate | null | undefined) ?? null,
      canChangeDue: figures.method === 'debt' && !!invoice && invoice.remaining > 0 && can(ctx.actor, 'debts.due_date') });
  });
}
