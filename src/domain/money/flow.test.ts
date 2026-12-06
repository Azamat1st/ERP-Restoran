import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { withTx } from '@/domain/platform';
import { makeWorld, resetDb, type World } from '@/testkit';
import { commissionOf, ddsSectionSql, ensurePlace, externalFlowSql, flowPnlSql, MONEY_FLOW_RULE, MONEY_FLOWS, moneyBalanceSql, postMoneyMovements } from './index';

// Ожидание — строки таблицы M.3.3 спецификации, переписанные руками: (раздел ДДС | null, раздел ОПиУ | null, знак значения ОПиУ).
const SPEC_TABLE: Record<string, [string | null, string | null, 1 | -1 | 0]> = {
  revenue_cash: ['receipts_sales', 'revenue', 1], revenue_card: ['receipts_sales', 'revenue', 1], revenue_delivery: ['receipts_sales', 'revenue', 1],
  refund: ['refunds', 'revenue', 1], commission: [null, 'expense', -1], expense: ['payments_expenses', 'expense', -1],
  other_income: ['receipts_other', 'other_income', 1], cash_surplus: ['receipts_other', 'other_income', 1], shortage_pending: [null, null, 0],
  shortage_write_off: [null, 'expense', -1], transfer: [null, null, 0], advance_issue: [null, null, 0], advance_return: [null, null, 0],
  goods_payment: ['payments_suppliers', null, 0], debt_payment: ['payments_suppliers', null, 0], salary_advance: ['payments_staff', null, 0],
  salary_payout: ['payments_staff', null, 0], founder_payout: ['payments_founders', null, 0], founder_deposit: ['receipts_founders', null, 0],
  tax_payroll: ['payments_taxes', null, 0], tax_other: ['payments_taxes', 'expense', -1], bank_fee: ['payments_bank_fees', 'expense', -1],
  salom_payment: ['receipts_other', null, 0], opening: ['opening', null, 0], correction: ['correction', null, 0],
};

describe('MONEY_FLOW_RULE: таблица M.3.3', () => {
  it('в таблице спецификации все виды и только они', () => {
    expect(Object.keys(SPEC_TABLE).sort()).toEqual([...MONEY_FLOWS].sort());
  });

  it.each(MONEY_FLOWS)('вид %s: ДДС и ОПиУ как в спецификации', (flow) => {
    const [dds, pnlSection, pnlSign] = SPEC_TABLE[flow];
    const rule = MONEY_FLOW_RULE[flow];
    expect(rule.dds).toBe(dds);
    expect(rule.pnl?.section ?? null).toBe(pnlSection);
    expect(rule.pnl?.sign ?? 0).toBe(pnlSign);
  });

  it('перемещения, авансы и подотчёт не попадают ни в ДДС, ни в ОПиУ (ТЗ:430)', () => {
    for (const flow of ['transfer', 'advance_issue', 'advance_return'] as const) {
      expect(MONEY_FLOW_RULE[flow]).toMatchObject({ dds: null, pnl: null, balanced: true });
    }
    expect(MONEY_FLOW_RULE.founder_payout.pnl).toBeNull();
  });

  it('приход и уход денег (отчёт за период): перемещения, комиссия, недостача до решения, начальный остаток и корректировка не входят', async () => {
    // Ожидание переписано руками из решения 1.4 части D+E, а не выведено из таблицы.
    const NOT_EXTERNAL = ['transfer', 'advance_issue', 'advance_return', 'commission', 'shortage_pending', 'shortage_write_off', 'opening', 'correction'];
    const res = await getDb().execute<{ flow: string; ext: boolean }>(sql`
      select f.flow, ${externalFlowSql(sql`f.flow`)} as ext from unnest(${`{${MONEY_FLOWS.join(',')}}`}::text[]) as f(flow)`);
    const external = res.rows.filter((r) => r.ext).map((r) => r.flow).sort();
    expect(external).toEqual(MONEY_FLOWS.filter((f) => !NOT_EXTERNAL.includes(f)).sort());
    expect(external).toEqual(expect.arrayContaining(['revenue_cash', 'expense', 'goods_payment', 'founder_deposit', 'salom_payment', 'tax_payroll']));
  });

  it('комиссия округляется до копейки один раз', () => {
    expect(commissionOf(100_000, 1.5)).toBe(1_500);
    expect(commissionOf(333, 1.5)).toBe(5); // 4,995 → 5
    expect(commissionOf(0, 2)).toBe(0);
  });
});

describe('«расход ≠ перемещение» на настоящих движениях', () => {
  let w: World;
  const T0 = new Date('2026-12-04T07:00:00Z');
  beforeEach(async () => {
    await resetDb();
    w = await makeWorld();
    w.setNow(T0);
  });

  it('перемещение не меняет итог и ОПиУ, расход меняет и то и другое', async () => {
    const articleId = randomUUID();
    const sourceId = randomUUID();
    const result = await withTx(async (tx) => {
      const till = await ensurePlace(tx, { kind: 'point_till', locationId: w.loc.rest1 }, T0);
      const main = await ensurePlace(tx, { kind: 'main_cash' }, T0);
      const sys = { now: T0 };
      await postMoneyMovements(tx, sys, { source: { kind: 'doc', id: sourceId }, revision: 1, lines: [{ placeId: till, amountDelta: 500_000, flow: 'revenue_cash', locationId: w.loc.rest1, businessDate: '2026-12-04' }] });
      await postMoneyMovements(tx, sys, { source: { kind: 'doc', id: randomUUID() }, revision: 1, lines: [
        { placeId: till, amountDelta: -200_000, flow: 'transfer' }, { placeId: main, amountDelta: 200_000, flow: 'transfer' }] });
      const pnlAfterTransfer = await pnl(tx);
      const totalAfterTransfer = await total(tx);
      await postMoneyMovements(tx, sys, { source: { kind: 'doc', id: randomUUID() }, revision: 1, lines: [{ placeId: main, amountDelta: -30_000, flow: 'expense', articleId }] });
      return { totalAfterTransfer, pnlAfterTransfer, pnlAfterExpense: await pnl(tx), totalAfterExpense: await total(tx) };
    });
    expect(result.totalAfterTransfer).toBe(500_000);
    expect(result.pnlAfterTransfer).toEqual({ revenue: 500_000, expense: 0 });
    expect(result.pnlAfterExpense).toEqual({ revenue: 500_000, expense: 30_000 });
    expect(result.totalAfterExpense).toBe(470_000);
  });

  it('раздел ДДС и баланс места считаются SQL-фрагментами владельца', async () => {
    const till = await withTx(async (tx) => {
      const id = await ensurePlace(tx, { kind: 'point_till', locationId: w.loc.rest2 }, T0);
      await postMoneyMovements(tx, { now: T0 }, { source: { kind: 'doc', id: randomUUID() }, revision: 1, lines: [{ placeId: id, amountDelta: 70_000, flow: 'revenue_cash' }] });
      return id;
    });
    const rows = await getDb().execute<{ section: string | null; balance: string }>(sql`
      select ${ddsSectionSql(sql`mv_x.flow`)} as section, ${moneyBalanceSql(sql`${till}::uuid`, sql`${T0}::timestamptz`)} as balance
      from money_movements mv_x where mv_x.place_id = ${till}`);
    expect(rows.rows[0]).toEqual({ section: 'receipts_sales', balance: '70000' });
    const before = await getDb().execute<{ balance: string }>(sql`select ${moneyBalanceSql(sql`${till}::uuid`, sql`${new Date('2026-12-04T06:00:00Z')}::timestamptz`)} as balance`);
    expect(before.rows[0].balance).toBe('0');
  });
});

async function pnl(tx: Parameters<Parameters<typeof withTx>[0]>[0]) {
  const r = await tx.execute<{ revenue: string; expense: string }>(sql`
    select coalesce(sum(mv_x.amount_delta * ${flowPnlSql(sql`mv_x.flow`, 'revenue')}), 0) as revenue,
           coalesce(sum(mv_x.amount_delta * ${flowPnlSql(sql`mv_x.flow`, 'expense')}), 0) as expense from money_movements mv_x`);
  return { revenue: Number(r.rows[0].revenue), expense: Number(r.rows[0].expense) };
}
async function total(tx: Parameters<Parameters<typeof withTx>[0]>[0]) {
  const r = await tx.execute<{ s: string }>(sql`select coalesce(sum(mv_x.amount_delta), 0) as s from money_movements mv_x where mv_x.place_id is not null`);
  return Number(r.rows[0].s);
}
