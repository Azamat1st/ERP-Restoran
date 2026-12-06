// Исправление сданной смены пересчитывает долг поставщику по строке «в долг» (M-21 × M-46).
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { cardTerminals, cashRegisters, dailyReports, deliveryAggregators, expenseArticles, locations } from '@/db/schema';
import { countShiftClose, openShift, submitShift, type ShiftLineInput } from '@/domain/cash';
import { reviseReport } from '@/domain/cash/control';
import { upsertExpenseArticle } from '@/domain/money';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { makePayrollWorld } from '@/testkit/payrollWorld';
import { getSupplierDebts } from '../index';

let w: World;
let reg: string; let term: string; let agg: string; let photo: string; let receipt: string; let article: string;
const DEC4 = new Date('2026-12-04T07:00:00Z');
const DAY = '2026-12-04';
const key = () => randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.data as T;
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(DEC4);
  await makePayrollWorld(w);
  const db = getDb();
  await db.update(locations).set({ hasCashRegister: true }).where(eq(locations.id, w.loc.rest1));
  await db.update(locations).set({ createdAt: new Date('2026-01-01T00:00:00Z') });
  [{ id: reg }] = await db.select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.locationId, w.loc.rest1));
  [{ id: term }] = await db.select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.locationId, w.loc.rest1));
  [{ id: agg }] = await db.select({ id: deliveryAggregators.id }).from(deliveryAggregators);
  must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Продукты в долг' }));
  [{ id: article }] = await db.select({ id: expenseArticles.id }).from(expenseArticles).where(eq(expenseArticles.name, 'Продукты в долг'));
  photo = await fakePhoto(w.ctx.rest1, { purpose: 'z_report' });
  receipt = await fakePhoto(w.ctx.rest1, { purpose: 'receipt' });
});

const lines = (debt: number | null): ShiftLineInput[] => [
  { kind: 'revenue_cash', registerId: reg, amount: 50_000_00, zNumber: 41, checks: 120, cumulativeTotal: 9_000_000_00, photoFileId: photo },
  { kind: 'revenue_card', terminalId: term, amount: 100_000_00 },
  { kind: 'revenue_delivery', aggregatorId: agg, amount: 20_000_00 },
  ...(debt === null ? [] : [{ kind: 'expense', articleId: article, payee: 'Мясной двор', amount: debt, paidBy: 'debt', supplierId: w.suppliers.meatYard, photoFileId: receipt } as ShiftLineInput]),
];
const debtTotal = async () => must(await getSupplierDebts(w.ctx.chief)).totals.debt;

async function runShift(debt: number) {
  const opened = 10_000_00;
  const { shiftId } = must(await openShift(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, kind: 'single', openedCount: opened, businessDate: DAY }));
  must(await countShiftClose(w.ctx.rest1, { shiftId, closingCount: opened + 50_000_00, lines: lines(debt), signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
  must(await submitShift(w.ctx.rest1, { shiftId, submitKey: key(), lines: lines(debt) }));
  const [report] = await getDb().select().from(dailyReports).where(and(eq(dailyReports.locationId, w.loc.rest1), eq(dailyReports.businessDate, DAY)));
  return { shiftId, reportId: report.id };
}

describe('правка сданной смены и расход «в долг»', () => {
  it('правка суммы строки «в долг» меняет долг поставщику, удаление строки — снимает его', async () => {
    const { shiftId } = await runShift(70_000);
    expect(await debtTotal()).toBe(70_000);
    w.setNow(new Date(DEC4.getTime() + 60_000));
    must(await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId, reason: 'уточнили сумму', lines: lines(40_000) }));
    expect(await debtTotal()).toBe(40_000);
    w.setNow(new Date(DEC4.getTime() + 120_000));
    must(await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId, reason: 'расход не наш', lines: lines(null) }));
    expect(await debtTotal()).toBe(0);
  });
});
