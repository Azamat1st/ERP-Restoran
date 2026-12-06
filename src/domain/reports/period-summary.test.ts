// «Отчёт за период» (R40–R45, решение 1 части D+E): строка на точку и «Без точки», итог сети = сумма строк; приход и уход без перемещений,
// закупка — в строке точки, куда она шла; отчёты дня «сдано / неполные / нет»; доступ — учредитель и гл. бухгалтер.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { countShiftClose, openShift, submitDayTotal, submitShift } from '@/domain/cash';
import { ensurePlace, postMoneyMovements, postOpeningBalance, upsertExpenseArticle, type MoneyLine } from '@/domain/money';
import { confirmAdvanceReceived, issueAdvance } from '@/domain/payables';
import { clock, withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { exportReport, getReportMeta, listReports, runReport } from './index';

let w: World;
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey ?? ''}`);
  return r.data;
};
const at = (day: string) => w.setNow(new Date(`${day}T07:00:00Z`)); // 10:00 по Москве — тот же день в поясе бизнеса
const PERIOD = { from: '2026-12-02', to: '2026-12-08' }; // 7 дней; «сегодня» — 10.12, вчера — 09.12, вне периода
const CASH1 = 40_000_00;
const EXPENSE1 = 5_000_00;
const MARKET_CASH = 30_000_00;
const DEPOSIT = 25_000_00;
const PURCHASE = 12_345_00;

/** Ресторан 1: сданная смена 03.12 с выручкой наличными; 04.12 смена открыта и не сдана — отчёт дня неполный. */
async function rest1Days() {
  at('2026-12-03');
  const lines = [{ kind: 'revenue_cash' as const, amount: CASH1 }];
  const { shiftId } = must(await openShift(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, kind: 'single', openedCount: 0 }));
  must(await countShiftClose(w.ctx.rest1, { shiftId, closingCount: CASH1, lines, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
  must(await submitShift(w.ctx.rest1, { shiftId, submitKey: randomUUID(), lines }));
  // расход кассы ресторана — прямо движением денег, со статьёй
  const article = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Хозтовары' }));
  await post([{ placeId: await place({ kind: 'point_till', locationId: w.loc.rest1 }), amountDelta: -EXPENSE1, flow: 'expense', articleId: article.id,
    locationId: w.loc.rest1, businessDate: '2026-12-03' } as MoneyLine]);
  at('2026-12-04');
  must(await openShift(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, kind: 'single', openedCount: 0 }));
}

const place = (p: Parameters<typeof ensurePlace>[1]) => withTx((tx) => ensurePlace(tx, p, w.ctx.admin.now));
const post = (lines: MoneyLine[]) => withTx((tx) => postMoneyMovements(tx, { now: w.ctx.admin.now }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, lines,
  allowOverdraft: true }));

async function purchaseToWarehouse(ctx: Ctx) {
  const photo = await fakePhoto(ctx, { purpose: 'receipt' });
  must(await submitPurchase(ctx, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.warehouse, invoiceNumber: null,
    noReceipt: false, receiptTotal: PURCHASE, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'debt',
    lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: PURCHASE, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: ctx.now.toISOString() }));
}

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-11-20T07:00:00Z')); // точки заведены 20.11 — раньше начала периода
  w = await makeWorld();
  await rest1Days();
  // Маркет: итог дня 05.12 наличными — отчёт дня сдан
  at('2026-12-05');
  must(await submitDayTotal(w.ctx.market, { idempotencyKey: randomUUID(), locationId: w.loc.market, businessDate: '2026-12-05', cash: MARKET_CASH }));
  // перемещения: из кассы Маркета в главную кассу и выдача подотчёта из главной кассы — ни прихода, ни ухода
  const main = await place({ kind: 'main_cash' });
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: 1_000_000_00 }));
  await post([{ placeId: await place({ kind: 'point_till', locationId: w.loc.market }), amountDelta: -10_000_00, flow: 'transfer', locationId: w.loc.market,
    businessDate: '2026-12-05' } as MoneyLine, { placeId: main, amountDelta: 10_000_00, flow: 'transfer' } as MoneyLine]);
  const adv = must(await issueAdvance(w.ctx.chief, { idempotencyKey: randomUUID(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 20_000_00, source: 'main_cash' }));
  must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }));
  // взнос учредителя без точки и закупка на склад «в долг» (денег не двигает)
  at('2026-12-06');
  await post([{ placeId: main, amountDelta: DEPOSIT, flow: 'founder_deposit' } as MoneyLine]);
  await purchaseToWarehouse(w.ctx.purchaser);
  // вне периода: взнос 09.12 не входит
  at('2026-12-09');
  await post([{ placeId: main, amountDelta: 7_000_00, flow: 'founder_deposit' } as MoneyLine]);
  at('2026-12-10');
});

const report = async (ctx: Ctx, filters: Record<string, unknown> = { period: PERIOD }) => must(await runReport(ctx, { reportId: 'period_summary', filters }));
const byId = (rows: Record<string, unknown>[], id: string) => rows.find((r) => r.id === id);

describe('отчёт за период: строки и итог сети', () => {
  it('выручка, расход, приход и уход без перемещений, оборот и чистый поток; «Без точки»; закупка — в строке склада', async () => {
    const { rows, totals } = await report(w.ctx.admin);
    expect(byId(rows, w.loc.rest1)).toMatchObject({ revenue: CASH1, expenses: EXPENSE1, moneyIn: CASH1, moneyOut: EXPENSE1,
      turnover: CASH1 + EXPENSE1, netFlow: CASH1 - EXPENSE1, purchases: 0 });
    // перемещение в главную кассу не уменьшило уход Маркета
    expect(byId(rows, w.loc.market)).toMatchObject({ revenue: MARKET_CASH, expenses: 0, moneyIn: MARKET_CASH, moneyOut: 0, turnover: MARKET_CASH, netFlow: MARKET_CASH });
    expect(byId(rows, w.loc.rest2)).toMatchObject({ revenue: 0, moneyIn: 0, moneyOut: 0, purchases: 0 });
    expect(byId(rows, w.loc.warehouse)).toMatchObject({ revenue: null, purchases: PURCHASE, moneyIn: 0, moneyOut: 0 });
    // начальный остаток, перевод из Маркета и выдача подотчёта — не приход; взнос учредителя без точки — приход «Без точки»; взнос 09.12 вне периода
    expect(byId(rows, 'none')).toMatchObject({ location: null, revenue: null, moneyIn: DEPOSIT, moneyOut: 0, turnover: DEPOSIT, netFlow: DEPOSIT, reportsSubmitted: null });
    expect(rows.at(-1)?.id).toBe('none');
    for (const key of ['revenue', 'expenses', 'moneyIn', 'moneyOut', 'turnover', 'netFlow', 'purchases', 'reportsSubmitted', 'reportsPartial', 'reportsMissing']) {
      const sum = rows.reduce((s, r) => s + (typeof r[key] === 'number' ? (r[key] as number) : 0), 0);
      expect(totals?.[key], key).toBe(sum);
    }
    expect(totals).toMatchObject({ revenue: CASH1 + MARKET_CASH, moneyIn: CASH1 + MARKET_CASH + DEPOSIT, moneyOut: EXPENSE1, purchases: PURCHASE });
  });

  it('отчёты дня: сдано / неполные / нет; итог дня Маркета — сдан; у склада и цеха пусто', async () => {
    const { rows } = await report(w.ctx.chief);
    expect(byId(rows, w.loc.rest1)).toMatchObject({ reportsSubmitted: 1, reportsPartial: 1, reportsMissing: 5 });
    expect(byId(rows, w.loc.market)).toMatchObject({ reportsSubmitted: 1, reportsPartial: 0, reportsMissing: 6 });
    expect(byId(rows, w.loc.rest2)).toMatchObject({ reportsSubmitted: 0, reportsPartial: 0, reportsMissing: 7 });
    for (const id of [w.loc.warehouse, w.loc.cex]) expect(byId(rows, id)).toMatchObject({ reportsSubmitted: null, reportsPartial: null, reportsMissing: null });
  });

  it('фильтр «Точка»: одна строка, без «Без точки»', async () => {
    const { rows } = await report(w.ctx.admin, { period: PERIOD, location: w.loc.warehouse });
    expect(rows.map((r) => r.id)).toEqual([w.loc.warehouse]);
  });

  it('xlsx отдаёт файл тем же запросом; доступ — учредитель и гл. бухгалтер, прочим FORBIDDEN и нет в списке', async () => {
    const file = await exportReport(w.ctx.chief, { reportId: 'period_summary', filters: { period: PERIOD } });
    expect(file.ok).toBe(true);
    expect(must(getReportMeta(w.ctx.chief, { reportId: 'period_summary' })).periodPresets).toBe(true);
    expect(getReportMeta(w.ctx.admin, { reportId: 'purchases' }).ok && must(getReportMeta(w.ctx.admin, { reportId: 'purchases' })).periodPresets).toBeFalsy();
    for (const role of ['ipacc', 'rest1', 'cashman', 'purchaser'] as const) {
      expect(getReportMeta(w.ctx[role], { reportId: 'period_summary' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect((await runReport(w.ctx[role], { reportId: 'period_summary', filters: { period: PERIOD } })).ok).toBe(false);
      expect(listReports(w.ctx[role]).map((m) => m.id)).not.toContain('period_summary');
    }
    expect(listReports(w.ctx.chief).find((m) => m.id === 'period_summary')).toBeTruthy();
  });
});
