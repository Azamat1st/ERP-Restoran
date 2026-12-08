// Долг покупателя (решение 16 части A2B): книга `customer_debt_entries` только на вставку, долг = Σ amount_delta.
// Записи: отгрузка (приёмка, исправление, отмена), оплата из банка, поправка учредителя (A01). Гашение «старые первыми» — при чтении,
// одним SQL-фрагментом `customerDebtsSql`: его берут карточка покупателя, список покупателей и отчёт «Нам должны».
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { customerDebtEntries, customers } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger';
import { err, localDateIn, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money, Result } from '@/domain/platform/types';
import { SALE_REASON_MIN, type CustomerDebt, type CustomerDebtEntryView, type CustomerDebtPosition, type CustomerDebtTotal } from './types';

/** Дата + n дней: календарная арифметика над 'YYYY-MM-DD' (пояс уже учтён в самой дате). */
export function plusDays(date: LocalDate, days: number): LocalDate {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/**
 * Строка покупателя под блокировкой (порядок: документ → точки → покупатель; банк: строка выписки → покупатель). `FOR NO KEY UPDATE`: книгу
 * долга она закрывает так же, но не спорит с `FOR KEY SHARE`, который вставка отгрузки со ссылкой на покупателя (FK) ставит ещё до точек, —
 * приёмка покупателем и новая отгрузка ему же с `FOR UPDATE` ждали друг друга накрест (40P01).
 */
export async function lockCustomer(tx: Tx, customerId: Id): Promise<{ id: Id; paymentDays: number }> {
  const [row] = await tx.select({ id: customers.id, paymentDays: customers.paymentDays }).from(customers)
    .where(eq(customers.id, customerId)).for('no key update');
  if (!row) fail('NOT_FOUND');
  return row;
}

/** «Принято покупателем» отгрузки — из события приёмки; приёмки не было — null. */
export async function acceptedOnOf(tx: Tx, documentId: Id): Promise<LocalDate | null> {
  const res = await tx.execute(sql`SELECT ao_e.data->>'acceptedOn' AS d FROM document_events ao_e
    WHERE ao_e.document_id = ${documentId}::uuid AND ao_e.kind = 'revised' AND ao_e.data ? 'acceptedOn' ORDER BY ao_e.id LIMIT 1`);
  return (res.rows[0] as { d: string } | undefined)?.d ?? null;
}

/**
 * Запись долга по отгрузке. Первая запись отгрузки — `shipment`, срок позиции всегда = «принято покупателем» + срок оплаты покупателя
 * (и когда первой ненулевой стала правка после приёмки «принято 0», ревью 08 №2); следующие — `correction` на разницу без срока.
 * Ноль не пишется; повтор того же ключа ничего не пишет.
 */
export async function recordSaleDebt(tx: Tx, ctx: Ctx, a: { documentId: Id; revision: number; customerId: Id; amountDelta: Money;
  businessDate: LocalDate; acceptedOn: LocalDate; dedupeKey?: string }): Promise<void> {
  if (a.amountDelta === 0) return;
  const customer = await lockCustomer(tx, a.customerId);
  const [prior] = await tx.select({ id: customerDebtEntries.id }).from(customerDebtEntries)
    .where(eq(customerDebtEntries.saleDocumentId, a.documentId)).limit(1);
  const kind = prior ? 'correction' as const : 'shipment' as const;
  await tx.insert(customerDebtEntries).values({
    customerId: customer.id, kind, amountDelta: a.amountDelta, saleDocumentId: a.documentId, sourceKind: 'sale', sourceId: a.documentId,
    revision: a.revision, businessDate: a.businessDate, dueDate: kind === 'shipment' ? plusDays(a.acceptedOn, customer.paymentDays) : null,
    dedupeKey: a.dedupeKey ?? `sale:${a.documentId}:${a.revision}`, createdBy: ctx.actor.userId, createdAt: ctx.now,
  }).onConflictDoNothing({ target: customerDebtEntries.dedupeKey });
}

/**
 * Оплата покупателя строкой выписки «Оплата от покупателя» (решение 17): запись `payment` на минус суммы датой строки банка —
 * день, когда деньги пришли. Внутренняя: права и закрытую неделю банка проверяет банк. Повтор той же строки ничего не пишет.
 */
export async function applyCustomerBankPayment(tx: Tx, ctx: Ctx, a: { lineId: Id; customerId: Id; amount: Money; businessDate: LocalDate }): Promise<void> {
  const customer = await lockCustomer(tx, a.customerId);
  await tx.insert(customerDebtEntries).values({
    customerId: customer.id, kind: 'payment', amountDelta: -a.amount, saleDocumentId: null, sourceKind: 'bank_line', sourceId: a.lineId, revision: 1,
    businessDate: a.businessDate, dueDate: null, dedupeKey: `bank_line:${a.lineId}`, createdBy: ctx.actor.userId, createdAt: ctx.now,
  }).onConflictDoNothing({ target: customerDebtEntries.dedupeKey });
}

/** Долг по одной отгрузке: Σ записей отгрузки и срок записи `shipment`; записей нет — null. */
export async function saleDebtOf(tx: Tx, documentId: Id): Promise<{ amount: Money; dueDate: LocalDate | null } | null> {
  const res = await tx.execute(sql`SELECT count(*)::int AS n, coalesce(sum(sd_e.amount_delta), 0)::bigint AS amount,
      max(sd_e.due_date) FILTER (WHERE sd_e.kind = 'shipment') AS due
    FROM customer_debt_entries sd_e WHERE sd_e.sale_document_id = ${documentId}::uuid`);
  const row = res.rows[0] as { n: number; amount: string | number; due: string | null } | undefined;
  return row && row.n > 0 ? { amount: Number(row.amount), dueDate: row.due } : null;
}

/**
 * Позиции долга покупателей с гашением «старые первыми» (решение 16). Позиции — отгрузка (Σ её записей, срок записи `shipment`) и
 * поправка «+» (срок = её дата); гашение — оплаты, поправки «−» и отгрузки с итогом < 0, по дате. Позиции гасятся по сроку: оплачено
 * позиции = сколько гашения дошло до неё; `paid_on` — дата гашения, закрывшего её; просрочка = (`paid_on` или сегодня) − срок, не меньше 0.
 * Переплата — строка `advance` с отрицательным остатком. Колонки: row_id, customer_id, customer, kind (`sale|adjustment|advance`),
 * document_id, number, accepted_on, due_date, amount, paid, remaining, paid_on, reason, overdue_days. Алиасы — `cd_`.
 */
export function customerDebtsSql(f: { customerId?: Id | null; today: LocalDate }): SQL {
  const own = f.customerId ? sql`cd_x.customer_id = ${f.customerId}::uuid` : sql`true`;
  return sql`WITH cd_e AS (SELECT cd_x.* FROM customer_debt_entries cd_x WHERE ${own}),
    cd_sale AS (
      SELECT customer_id, sale_document_id AS document_id, sum(amount_delta)::bigint AS amount,
        max(due_date) FILTER (WHERE kind = 'shipment') AS due_date, max(business_date) FILTER (WHERE kind = 'shipment') AS accepted_on,
        max(business_date) AS last_date
      FROM cd_e WHERE sale_document_id IS NOT NULL GROUP BY customer_id, sale_document_id),
    cd_pos AS (
      SELECT customer_id, 'sale'::text AS kind, document_id, document_id::text AS row_id, amount, coalesce(due_date, last_date) AS due_date,
        coalesce(accepted_on, last_date) AS accepted_on, NULL::text AS reason
      FROM cd_sale WHERE amount > 0
      UNION ALL
      SELECT customer_id, 'adjustment', NULL::uuid, id::text, amount_delta::bigint, business_date, business_date, reason
      FROM cd_e WHERE sale_document_id IS NULL AND amount_delta > 0),
    cd_cr AS (
      SELECT customer_id, (-amount_delta)::bigint AS amount, business_date AS on_date, created_at, id::text AS ord
      FROM cd_e WHERE sale_document_id IS NULL AND amount_delta < 0
      UNION ALL
      SELECT customer_id, (-amount)::bigint, last_date, NULL::timestamptz, document_id::text FROM cd_sale WHERE amount < 0),
    cd_crc AS (SELECT customer_id, on_date, sum(amount) OVER (PARTITION BY customer_id ORDER BY on_date, created_at NULLS FIRST, ord) AS cum FROM cd_cr),
    cd_tot AS (
      SELECT cd_c.id AS customer_id, coalesce((SELECT sum(amount) FROM cd_cr WHERE cd_cr.customer_id = cd_c.id), 0)::bigint AS credit,
        coalesce((SELECT sum(amount) FROM cd_pos WHERE cd_pos.customer_id = cd_c.id), 0)::bigint AS debit
      FROM customers cd_c WHERE cd_c.id IN (SELECT customer_id FROM cd_e)),
    cd_posc AS (SELECT cd_p.*, sum(cd_p.amount) OVER (PARTITION BY cd_p.customer_id ORDER BY cd_p.due_date, cd_p.accepted_on, cd_p.row_id) AS cum_end FROM cd_pos cd_p),
    cd_paid AS (
      SELECT cd_p.*, least(cd_p.amount, greatest(cd_t.credit - (cd_p.cum_end - cd_p.amount), 0))::bigint AS paid
      FROM cd_posc cd_p JOIN cd_tot cd_t ON cd_t.customer_id = cd_p.customer_id),
    cd_rows AS (
      SELECT cd_p.row_id, cd_p.customer_id, cd_p.kind, cd_p.document_id, cd_p.accepted_on, cd_p.due_date, cd_p.amount, cd_p.paid,
        (cd_p.amount - cd_p.paid)::bigint AS remaining,
        CASE WHEN cd_p.paid = cd_p.amount THEN (SELECT cd_k.on_date FROM cd_crc cd_k WHERE cd_k.customer_id = cd_p.customer_id
          AND cd_k.cum >= cd_p.cum_end ORDER BY cd_k.cum LIMIT 1) END AS paid_on,
        cd_p.reason
      FROM cd_paid cd_p
      UNION ALL
      SELECT 'advance:' || cd_t.customer_id::text, cd_t.customer_id, 'advance', NULL::uuid, NULL, NULL, NULL::bigint, NULL::bigint,
        (cd_t.debit - cd_t.credit)::bigint, NULL, NULL
      FROM cd_tot cd_t WHERE cd_t.credit > cd_t.debit)
    SELECT cd_r.*, cd_c.name AS customer, cd_d.number,
      CASE WHEN cd_r.due_date IS NULL THEN 0 ELSE greatest(coalesce(cd_r.paid_on, ${f.today})::date - cd_r.due_date::date, 0) END AS overdue_days
    FROM cd_rows cd_r JOIN customers cd_c ON cd_c.id = cd_r.customer_id LEFT JOIN documents cd_d ON cd_d.id = cd_r.document_id`;
}

/** Строка `customerDebtsSql` как она приходит из базы. */
export type CustomerDebtRow = { row_id: string; customer_id: string; customer: string; kind: 'sale' | 'adjustment' | 'advance';
  document_id: string | null; number: number | string | null; accepted_on: string | null; due_date: string | null;
  amount: string | number | null; paid: string | number | null; remaining: string | number; paid_on: string | null; reason: string | null;
  overdue_days: number | string };

const num = (v: string | number | null) => (v === null ? 0 : Number(v));

function toPosition(r: CustomerDebtRow): CustomerDebtPosition {
  return { id: r.row_id, kind: r.kind === 'adjustment' ? 'adjustment' : 'sale', documentId: r.document_id, number: r.number === null ? null : Number(r.number),
    acceptedOn: r.accepted_on, dueDate: r.due_date, amount: num(r.amount), paid: num(r.paid), remaining: num(r.remaining), paidOn: r.paid_on,
    overdueDays: Number(r.overdue_days), reason: r.reason };
}

const isOverdue = (p: CustomerDebtPosition, today: LocalDate) => p.remaining > 0 && p.dueDate !== null && p.dueDate < today;

async function businessToday(ctx: Ctx): Promise<LocalDate> {
  return localDateIn(ctx.now, (await getSettings()).timezone);
}

/** Долг покупателя для карточки: остаток, просрочено, аванс, позиции с гашением и история записей. Учредитель и гл. бухгалтер. */
export async function getCustomerDebt(ctx: Ctx, input: { customerId: Id }): Promise<Result<CustomerDebt>> {
  if (!can(ctx.actor, 'sales.debts.view')) return err('FORBIDDEN');
  const parsed = z.object({ customerId: z.uuid('errors.field.invalid') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const db = getDb();
  const { customerId } = parsed.data;
  const [customer] = await db.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId));
  if (!customer) return err('NOT_FOUND');
  const today = await businessToday(ctx);
  const rows = (await db.execute(sql`SELECT * FROM (${customerDebtsSql({ customerId, today })}) q ORDER BY q.due_date NULLS LAST, q.row_id`)).rows as CustomerDebtRow[];
  const positions = rows.filter((r) => r.kind !== 'advance').map(toPosition);
  const advanceRow = rows.find((r) => r.kind === 'advance');
  const history = (await db.execute(sql`SELECT ch_e.id::text, ch_e.kind, ch_e.amount_delta::bigint AS amount, ch_e.business_date, ch_e.created_at,
      ch_e.sale_document_id::text AS document_id, ch_d.number, ch_e.reason, ch_u.full_name AS by_name
    FROM customer_debt_entries ch_e LEFT JOIN documents ch_d ON ch_d.id = ch_e.sale_document_id LEFT JOIN users ch_u ON ch_u.id = ch_e.created_by
    WHERE ch_e.customer_id = ${customerId}::uuid ORDER BY ch_e.created_at DESC, ch_e.id DESC LIMIT 200`)).rows as {
      id: string; kind: CustomerDebtEntryView['kind']; amount: string; business_date: string; created_at: Date | string; document_id: string | null;
      number: number | null; reason: string | null; by_name: string | null }[];
  const balance = rows.reduce((t, r) => t + num(r.remaining), 0);
  return ok({
    customerId, today, balance, advance: advanceRow ? -num(advanceRow.remaining) : 0,
    overdue: positions.filter((p) => isOverdue(p, today)).reduce((t, p) => t + p.remaining, 0),
    positions,
    history: history.map((h) => ({ id: h.id, kind: h.kind, amount: Number(h.amount), businessDate: h.business_date, createdAt: new Date(h.created_at).toISOString(),
      documentId: h.document_id, number: h.number === null ? null : Number(h.number), reason: h.reason, byName: h.by_name })),
    canAdjust: can(ctx.actor, 'sales.debt.adjust'),
  });
}

/** Долг и просрочено по каждому покупателю с записями — для списка покупателей. Учредитель и гл. бухгалтер. */
export async function listCustomerDebtTotals(ctx: Ctx): Promise<Result<CustomerDebtTotal[]>> {
  if (!can(ctx.actor, 'sales.debts.view')) return err('FORBIDDEN');
  const today = await businessToday(ctx);
  const rows = (await getDb().execute(sql`SELECT q.customer_id::text, sum(q.remaining)::bigint AS balance,
      coalesce(sum(q.remaining) FILTER (WHERE q.kind <> 'advance' AND q.remaining > 0 AND q.due_date < ${today}), 0)::bigint AS overdue
    FROM (${customerDebtsSql({ today })}) q GROUP BY q.customer_id`)).rows as { customer_id: string; balance: string; overdue: string }[];
  return ok(rows.map((r) => ({ customerId: r.customer_id, balance: Number(r.balance), overdue: Number(r.overdue) })));
}

const adjustSchema = z.object({
  idempotencyKey: z.string().min(1).max(100),
  customerId: z.uuid('errors.field.invalid'),
  amountDelta: z.number().int('errors.field.invalid').refine((v) => v !== 0, 'sales.err.amountZero')
    .refine((v) => Math.abs(v) <= Number.MAX_SAFE_INTEGER, 'errors.field.invalid'),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid'),
  reason: z.string().trim().min(SALE_REASON_MIN, 'sales.err.reasonShort').max(500),
});

/** Повтор ключа поправки: тот же автор — та же запись (`replayed`), чужой — CONFLICT. */
async function adjustmentReplay(tx: Tx, ctx: Ctx, dedupeKey: string): Promise<Result<{ id: Id }> | null> {
  const [prior] = await tx.select({ id: customerDebtEntries.id, by: customerDebtEntries.createdBy }).from(customerDebtEntries)
    .where(and(eq(customerDebtEntries.dedupeKey, dedupeKey), eq(customerDebtEntries.kind, 'adjustment')));
  if (!prior) return null;
  return prior.by === ctx.actor.userId ? { ok: true, data: { id: prior.id }, replayed: true } : err('CONFLICT', 'ledger.idempotencyKeyTaken');
}

/**
 * «Поправка долга» (A01): учредитель вносит ± с причиной — начальный долг при запуске (и старые оплаты без покупателя), списание
 * безнадёжного, исправление ошибочного разноса. «+» — отдельная позиция со сроком = дате поправки, «−» — гашение по общему правилу.
 */
export async function addCustomerDebtAdjustment(ctx: Ctx, input: { idempotencyKey: string; customerId: Id; amountDelta: Money;
  businessDate: LocalDate; reason: string }): Promise<Result<{ id: Id }>> {
  if (!can(ctx.actor, 'sales.debt.adjust')) return err('FORBIDDEN');
  const parsed = adjustSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (a.businessDate > (await businessToday(ctx))) return err('VALIDATION', 'errors.validation', { fields: { businessDate: 'sales.err.adjustDate' } });
  const dedupeKey = `manual:${a.idempotencyKey}`;
  return catchFailure(() => withTx(async (tx) => {
    const replayed = await adjustmentReplay(tx, ctx, dedupeKey);
    if (replayed) return replayed;
    const customer = await lockCustomer(tx, a.customerId);
    const [row] = await tx.insert(customerDebtEntries).values({
      customerId: customer.id, kind: 'adjustment', amountDelta: a.amountDelta, saleDocumentId: null, sourceKind: 'manual', sourceId: a.idempotencyKey,
      revision: 1, businessDate: a.businessDate, dueDate: a.amountDelta > 0 ? a.businessDate : null, reason: a.reason, dedupeKey,
      createdBy: ctx.actor.userId, createdAt: ctx.now,
    }).onConflictDoNothing({ target: customerDebtEntries.dedupeKey }).returning({ id: customerDebtEntries.id });
    if (row) return ok({ id: row.id });
    return (await adjustmentReplay(tx, ctx, dedupeKey)) ?? err('CONFLICT', 'ledger.idempotencyKeyTaken');
  }));
}
