// Сходимость выписки (M-59): начало + поступления − списания = конец и остаток ERP по счёту = конечному остатку банка.
import { and, eq, sql } from 'drizzle-orm';
import { alerts, bankAccounts, bankStatements } from '@/db/schema';
import { autoClose, raise } from '@/domain/alerts';
import { ensurePlace } from '@/domain/money';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';

type StatementRow = typeof bankStatements.$inferSelect;
export const balanceKey = (statementId: Id) => `account_balance_mismatch:${statementId}`;

/** Остаток ERP по счёту на конец периода выписки: сумма движений места с датой не позже конца периода. */
async function erpBalance(tx: Tx, ctx: Ctx, st: StatementRow): Promise<number> {
  const placeId = await ensurePlace(tx, { kind: 'bank_account', refId: st.bankAccountId, legalEntityId: st.legalEntityId }, ctx.now);
  const r = await tx.execute(sql`select coalesce(sum(m.amount_delta), 0)::bigint as bal from money_movements m where m.place_id = ${placeId} and coalesce(m.business_date, '0001-01-01'::date) <= ${st.periodTo}::date`);
  return Number(r.rows[0]?.bal ?? 0);
}

/**
 * Проверяет выписку и поднимает или гасит `account_balance_mismatch`. `linesDiff` — расхождение итогов шапки со строками файла (известно только при загрузке).
 * Тревога, поднятая из-за самой выписки (разница ≠ 0), сама не гаснет: её закрывает человек.
 */
export async function checkStatementBalance(tx: Tx, ctx: Ctx, st: StatementRow, linesDiff = 0): Promise<{ diff: number | null; erpDiff: number | null }> {
  if (st.opening === null || st.closing === null || st.totalIn === null || st.totalOut === null) return { diff: null, erpDiff: null };
  const diff = st.opening + st.totalIn - st.totalOut - st.closing || linesDiff;
  const erp = await erpBalance(tx, ctx, st);
  const erpDiff = st.closing - erp;
  if (diff === 0 && erpDiff === 0) { await autoClose(tx, { dedupeKey: balanceKey(st.id), reasonKey: 'bank.alert.converged', at: ctx.now }); return { diff, erpDiff }; }
  const [acc] = await tx.select({ n: bankAccounts.accountNumber }).from(bankAccounts).where(eq(bankAccounts.id, st.bankAccountId));
  await raise(tx, { type: 'account_balance_mismatch', dedupeKey: balanceKey(st.id), at: ctx.now,
    data: { account: acc?.n ?? '—', period: `${st.periodFrom} — ${st.periodTo}`, diff, opening: st.opening, closing: st.closing, erpBalance: erp, erpDiff } });
  return { diff, erpDiff };
}

/** После решения по строке: открытые тревоги сходимости по счёту пересчитываются; сошлось — гаснут. */
export async function recheckAccountBalances(tx: Tx, ctx: Ctx, bankAccountId: Id): Promise<void> {
  const rows = await tx.select({ st: bankStatements, d: alerts.data }).from(bankStatements)
    .innerJoin(alerts, and(eq(alerts.dedupeKey, sql`'account_balance_mismatch:' || ${bankStatements.id}::text`), sql`${alerts.status} in ('open', 'waiting_explanation')`))
    .where(eq(bankStatements.bankAccountId, bankAccountId));
  for (const { st, d } of rows) {
    if (((d as { diff?: number } | null)?.diff ?? 0) !== 0) continue;
    await checkStatementBalance(tx, ctx, st);
  }
}
