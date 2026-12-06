// Остальные денежные отчёты таска 30: доступ по ролям (иначе FORBIDDEN), запросы выполняются с фильтрами, область «чужой не видит чужих строк».
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { createPaymentRequest } from '@/domain/payables';
import { ensurePlace, postMoneyMovements, upsertExpenseArticle, type MoneyLine } from '@/domain/money';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { runReport } from './index';
import type { ReportId } from './types';

let w: World;
beforeEach(async () => { await resetDb(); w = await makeWorld(); });

const run = (ctx: Ctx, reportId: ReportId, filters: Record<string, unknown> = {}) => runReport(ctx, { reportId, filters });
const PERIOD = { period: { from: '2026-12-01', to: '2026-12-31' } };

type Who = keyof World['ctx'];
const MATRIX: { id: ReportId; allowed: Who[]; denied: Who[]; filters?: Record<string, unknown> }[] = [
  { id: 'bank_lines', allowed: ['admin', 'chief', 'ipacc'], denied: ['cashman', 'rest1', 'purchaser'], filters: { ...PERIOD, status: 'to_sort' } },
  { id: 'payment_requests', allowed: ['admin', 'chief', 'ipacc', 'rest1', 'purchaser'], denied: ['cashman', 'warehouse', 'cex'], filters: { ...PERIOD, status: 'submitted' } },
  { id: 'inter_entity_debts', allowed: ['admin', 'chief'], denied: ['ipacc', 'rest1', 'purchaser'] },
  { id: 'employee_debts', allowed: ['admin', 'chief', 'rest1'], denied: ['ipacc', 'cashman', 'purchaser'] },
  { id: 'payroll_fot', allowed: ['admin', 'chief'], denied: ['ipacc', 'rest1', 'cashman'] },
  { id: 'cash_transfers', allowed: ['admin', 'chief', 'rest1', 'cashman'], denied: ['ipacc', 'purchaser'], filters: { ...PERIOD, kind: 'pickup' } },
  { id: 'cash_discrepancies', allowed: ['admin', 'chief', 'rest1'], denied: ['ipacc', 'cashman', 'purchaser'], filters: PERIOD },
];

describe('денежные отчёты: доступ и выполнение запроса', () => {
  for (const { id, allowed, denied, filters } of MATRIX) {
    it(`${id}: разрешённые роли получают таблицу, остальные — FORBIDDEN`, async () => {
      for (const who of allowed) {
        const res = await run(w.ctx[who], id, filters);
        expect(res.ok, `${id} для ${who}`).toBe(true);
        if (res.ok) expect(res.data.rows).toEqual([]);
      }
      for (const who of denied) expect((await run(w.ctx[who], id, filters)).ok, `${id} для ${who}`).toBe(false);
    });
  }
});

describe('«Заявки на оплату» (payment_requests): область', () => {
  it('закупщик видит свои, чужой закупщик — нет; бух. по ИП — только свои ИП; итоги = сумма строк', async () => {
    const make = (ctx: Ctx, amount: number, legalEntityId: string) => createPaymentRequest(ctx, { idempotencyKey: randomUUID(), payeeName: 'ООО Мясо', amount, legalEntityId,
      purpose: 'За мясо', dueDate: '2026-12-06' });
    const a = await make(w.ctx.purchaser, 100_000, LE.ip1);
    const b = await make(w.ctx.chief, 70_000, LE.ip3);
    expect(a.ok && b.ok).toBe(true);
    const chief = await run(w.ctx.chief, 'payment_requests');
    expect(chief.ok && chief.data.rows.length).toBe(2);
    if (chief.ok) expect(chief.data.totals).toMatchObject({ amount: 170_000 });
    const mine = await run(w.ctx.purchaser, 'payment_requests');
    expect(mine.ok && mine.data.rows.map((r) => r.amount)).toEqual([100_000]);
    const other = await run(w.ctx.purchaser2, 'payment_requests');
    expect(other.ok && other.data.rows).toEqual([]);
    const ip3 = await run(w.ctx.ipacc2, 'payment_requests');
    expect(ip3.ok && ip3.data.rows.map((r) => r.amount)).toEqual([70_000]);
  });
});

describe('«Сравнение точек»: денежные колонки в том же определении', () => {
  it('выручка и расходы точки из движений денег, итоги = сумма строк; склад-только роли отчёта не видят', async () => {
    const T0 = new Date('2026-12-04T07:00:00Z');
    w.setNow(T0);
    const art = await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Хозтовары' });
    if (!art.ok) throw new Error('article');
    const till = await withTx((tx) => ensurePlace(tx, { kind: 'point_till', locationId: w.loc.rest1 }, T0));
    const post = (lines: MoneyLine[]) => withTx((tx) => postMoneyMovements(tx, { now: T0 }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, lines, allowOverdraft: true }));
    const base = { placeId: till, locationId: w.loc.rest1, businessDate: '2026-12-03' };
    await post([{ ...base, amountDelta: 1_000_00, flow: 'revenue_cash' } as MoneyLine]);
    await post([{ ...base, amountDelta: -100_00, flow: 'expense', articleId: art.data.id } as MoneyLine]);
    const res = await run(w.ctx.chief, 'locations_compare', PERIOD);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const r1 = res.data.rows.find((r) => r.location === 'Ресторан 1');
    expect(r1).toMatchObject({ revenue: 1_000_00, expenses: 100_00 });
    expect(res.data.totals).toMatchObject({ revenue: 1_000_00, expenses: 100_00 });
    for (const who of ['rest1', 'cashman', 'ipacc'] as const) expect((await run(w.ctx[who], 'locations_compare', PERIOD)).ok, who).toBe(false);
  });
});

describe('«Кассовая книга» (cash_book): область на данных', () => {
  it('управляющий видит движения только своей кассы, учредитель и гл. бухгалтер — все; итог = сумма строк; бух. по ИП — FORBIDDEN', async () => {
    const T0 = new Date('2026-12-04T07:00:00Z');
    w.setNow(T0);
    const post = async (locationId: string, amountDelta: number) => {
      const placeId = await withTx((tx) => ensurePlace(tx, { kind: 'point_till', locationId }, T0));
      await withTx((tx) => postMoneyMovements(tx, { now: T0 }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true,
        lines: [{ placeId, locationId, businessDate: '2026-12-03', amountDelta, flow: 'revenue_cash' } as MoneyLine] }));
    };
    await post(w.loc.rest1, 500_00);
    await post(w.loc.rest2, 300_00);
    const mine = await run(w.ctx.rest1, 'cash_book', PERIOD);
    expect(mine.ok && mine.data.rows.map((r) => r.amount)).toEqual([500_00]);
    const other = await run(w.ctx.rest2, 'cash_book', PERIOD);
    expect(other.ok && other.data.rows.map((r) => r.amount)).toEqual([300_00]);
    const all = await run(w.ctx.chief, 'cash_book', PERIOD);
    expect(all.ok && all.data.rows.length).toBe(2);
    if (all.ok) expect(all.data.totals).toMatchObject({ amount: 800_00 });
    const picked = await run(w.ctx.rest1, 'cash_book', { ...PERIOD, location: w.loc.rest2 });
    expect(picked.ok && picked.data.rows.map((r) => r.amount)).not.toContain(300_00);
    expect((await run(w.ctx.ipacc, 'cash_book', PERIOD)).ok).toBe(false);
  });
});
