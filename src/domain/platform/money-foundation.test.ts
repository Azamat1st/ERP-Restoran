import { beforeEach, describe, expect, it } from 'vitest';
import { updateSettings } from '@/domain/catalog';
import { makeWorld, resetDb, type World } from '@/testkit';
import { DEFAULT_THRESHOLDS, MONEY_THRESHOLDS, THRESHOLD_GROUP_KEYS, type Thresholds } from './defaults';
import { withTx } from './db';
import { nextNumber } from './numbers';
import { EVENT_ENTITIES, MONEY_NUMBER_SERIES, NUMBER_SERIES, ROLES } from './types';

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

describe('общие списки второго круга объявлены заранее (M01)', () => {
  it('роли, серии номеров и сущности событий', () => {
    expect(ROLES).toEqual(expect.arrayContaining(['chief_accountant', 'ip_accountant', 'cash_manager']));
    expect(ROLES).toHaveLength(8);
    expect(EVENT_ENTITIES).toEqual(expect.arrayContaining(['payment_request', 'advance', 'employee', 'employee_request', 'payroll_adjustment', 'payroll_payout', 'hr_document']));
  });

  it('у каждой серии номеров есть последовательность в базе: номера идут подряд', async () => {
    for (const series of MONEY_NUMBER_SERIES) {
      expect(NUMBER_SERIES).toContain(series);
      const [a, b] = await withTx(async (tx) => [await nextNumber(tx, series), await nextNumber(tx, series)]);
      expect(b, series).toBe(a + 1);
    }
  });
});

describe('пороги и сроки (M.3.7)', () => {
  it('каждый ключ состоит ровно в одной группе; значения по умолчанию из ТЗ', () => {
    const grouped = Object.values(THRESHOLD_GROUP_KEYS).flat();
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual(Object.keys(DEFAULT_THRESHOLDS).sort());
    expect(DEFAULT_THRESHOLDS).toMatchObject({ cashDiscrepancyCommentMax: 20_000, reportDeadlineMinutes: 600, receiptPhotoMin: 100_000,
      managerCashLimit: 70_000_000, managerHandoverDays: 7, founderPayoutBothMin: 30_000_000, cardReconTolerancePct: 0.5,
      cardReconToleranceAbs: 50_000, payrollAdvanceWarnPct: 50, timesheetCloseDay: 3, defaultNormDays: 22, minReserve: 200_000_000, alertEscalationHours: 48 });
    for (const key of MONEY_THRESHOLDS) expect(Number.isInteger(DEFAULT_THRESHOLDS[key as keyof Thresholds]), key).toBe(true);
  });

  it('учредитель меняет порог — действует сразу; не учредитель — FORBIDDEN; копейки только целые, проценты 0–100', async () => {
    const set = (ctx = w.ctx.admin, thresholds: Partial<Thresholds> = { managerCashLimit: 50_000_000, alertEscalationHours: 24 }) => updateSettings(ctx, { thresholds });
    const done = await set();
    expect(done.ok && done.data.thresholds).toMatchObject({ managerCashLimit: 50_000_000, alertEscalationHours: 24, cashDiscrepancyCommentMax: 20_000 });
    for (const ctx of [w.ctx.chief, w.ctx.rest1, w.ctx.ipacc]) expect((await set(ctx)).ok, ctx.actor.fullName).toBe(false);
    expect((await set(w.ctx.admin, { managerCashLimit: 10.5 })).ok).toBe(false);
    expect((await set(w.ctx.admin, { payrollAdvanceWarnPct: 150 })).ok).toBe(false);
    expect((await set(w.ctx.admin, { alertEscalationHours: 0 })).ok).toBe(false);
  });
});
