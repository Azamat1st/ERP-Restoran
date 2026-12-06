import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, cardTerminals, incomeArticles, cashRegisters, commissionRates, cashShortages, deliveryAggregators, employees, locations, moneyMovements, shiftLines, shifts } from '@/db/schema';
import { storePhoto } from '@/domain/files';
import { employeeDebtBalance } from '@/domain/payroll';
import { upsertExpenseArticle, upsertIncomeArticle } from '@/domain/money';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { confirmAdvancePin, countShiftClose, decideShortage, getDailyReport, getShiftForm, markShiftNotWorked, openShift, reportDueRows, revenueSql, submitShift,
  type ShiftLineInput } from './index';
import { reviseReport } from './control';

let w: World;
let pw: PayrollWorld;
let reg: string; let term: string; let agg: string; let article: string; let incomeArticle: string; let rentArticle: string; let photo: string; let receipt: string;
const DEC4 = new Date('2026-12-04T07:00:00Z');
const DAY = '2026-12-04';
const db = () => getDb();

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(DEC4);
  pw = await makePayrollWorld(w);
  await db().update(locations).set({ hasCashRegister: true }).where(eq(locations.id, w.loc.rest1));
  [{ id: reg }] = await db().select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.locationId, w.loc.rest1));
  [{ id: term }] = await db().select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.locationId, w.loc.rest1));
  [{ id: agg }] = await db().select({ id: deliveryAggregators.id }).from(deliveryAggregators);
  // ставку задним числом команда не принимает (таск 06), поэтому историческую кладём прямо в таблицу
  await db().insert(commissionRates).values([{ terminalId: term, pct: 1.5, effectiveFrom: '2026-01-01', createdAt: DEC4 }, { aggregatorId: agg, pct: 20, effectiveFrom: '2026-01-01', createdAt: DEC4 }]);
  const made = await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Хозтовары' });
  if (!made.ok) throw new Error('article');
  article = made.data.id;
  const income = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Продажа тары' });
  const rent = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Аренда кафе', isRent: true, tenant: 'ООО Кафе', recurrence: 'monthly', expectedAmount: 50_000_00 });
  if (!income.ok || !rent.ok) throw new Error('income article');
  incomeArticle = income.data.id;
  rentArticle = rent.data.id;
  photo = await fakePhoto(w.ctx.rest1, { purpose: 'z_report' });
  receipt = await fakePhoto(w.ctx.rest1, { purpose: 'receipt' });
});

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};
const open = (count: number, over: Partial<Parameters<typeof openShift>[1]> = {}) =>
  openShift(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, kind: 'single', openedCount: count, ...over });
const revenue = (): ShiftLineInput[] => [
  { kind: 'revenue_cash', registerId: reg, amount: 50_000_00, zNumber: 41, checks: 120, cumulativeTotal: 9_000_000_00, photoFileId: photo },
  { kind: 'revenue_card', terminalId: term, amount: 100_000_00 },
  { kind: 'revenue_delivery', aggregatorId: agg, amount: 20_000_00 },
];
const pinOf = { workerId: '', pin: REST_WORKER_PIN };
const count = (shiftId: string, closingCount: number, lines: ShiftLineInput[]) =>
  countShiftClose(w.ctx.rest1, { shiftId, closingCount, lines, signer: { ...pinOf, workerId: w.workers.rest1Worker.id } });
const submit = (shiftId: string, lines: ShiftLineInput[], over: Partial<Parameters<typeof submitShift>[1]> = {}) =>
  submitShift(w.ctx.rest1, { shiftId, submitKey: randomUUID(), lines, ...over });
/** Открыть → пересчитать → сдать; возвращает id смены. */
async function runShift(opened: number, closing: number, lines: ShiftLineInput[], over: Partial<Parameters<typeof submitShift>[1]> = {}) {
  const { shiftId } = must(await open(opened));
  must(await count(shiftId, closing, lines));
  const done = await submit(shiftId, lines, over);
  return { shiftId, done };
}
const flowSum = async (shiftId: string, flow: string) => Number((await db().select({ s: sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)` }).from(moneyMovements)
  .where(and(eq(moneyMovements.sourceId, shiftId), eq(moneyMovements.flow, flow as never))))[0].s);
const alertTypes = async () => (await db().select({ type: alerts.type }).from(alerts)).map((a) => a.type).sort();

describe('открытие смены вслепую (M-10)', () => {
  it('«сдано прошлой сменой» отдаётся только после записи «принято»; разница ≠ 0 поднимает shift_gap', async () => {
    await runShift(10_000_00, 60_000_00, revenue());
    w.setNow(new Date('2026-12-05T07:00:00Z'));
    const next = must(await open(59_500_00, { businessDate: '2026-12-05' }));
    expect(next).toMatchObject({ handedOver: 60_000_00, diff: -500_00 });
    const gaps = await db().select().from(alerts).where(eq(alerts.type, 'shift_gap'));
    expect(gaps.map((g) => g.data)).toContainEqual(expect.objectContaining({ expected: 60_000_00, counted: 59_500_00, diff: -500_00 }));
  });

  it('совпало с прошлой сменой — тревоги нет', async () => {
    await runShift(0, 50_000_00, revenue().slice(0, 1));
    w.setNow(new Date('2026-12-05T07:00:00Z'));
    must(await open(50_000_00, { businessDate: '2026-12-05' }));
    expect(await alertTypes()).toEqual([]);
  });

  it('повтор ключа — та же смена; чужая точка и чужой ключ — отказ', async () => {
    const key = randomUUID();
    const a = must(await open(0, { idempotencyKey: key }));
    const again = await open(0, { idempotencyKey: key });
    expect(again.ok && again.replayed && again.data.shiftId).toBe(a.shiftId);
    const foreign = await openShift(w.ctx.rest2, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, kind: 'single', openedCount: 0 });
    expect(!foreign.ok && foreign.error.code).toBe('FORBIDDEN');
    const taken = await openShift(w.ctx.admin, { idempotencyKey: key, locationId: w.loc.rest1, kind: 'single', openedCount: 0 });
    expect(!taken.ok && taken.error.messageKey).toBe('ledger.idempotencyKeyTaken');
    const second = await open(0);
    expect(!second.ok && second.error.messageKey).toBe('cash.err.shiftExists');
  });
});

describe('сдача смены: выручка по ККТ, терминалу, агрегатору (M-11)', () => {
  it('пишет движения источником shift: наличные в кассу, карта и доставка «в пути», комиссия по % ставки', async () => {
    const { shiftId, done } = await runShift(10_000_00, 60_000_00, revenue());
    expect(must(done)).toMatchObject({ expected: 60_000_00, diff: 0, reportStatus: 'submitted' });
    expect(await flowSum(shiftId, 'revenue_cash')).toBe(50_000_00);
    expect(await flowSum(shiftId, 'revenue_card')).toBe(100_000_00);
    expect(await flowSum(shiftId, 'revenue_delivery')).toBe(20_000_00);
    expect(await flowSum(shiftId, 'commission')).toBe(-(1_500_00 + 4_000_00));
    expect(await flowSum(shiftId, 'correction')).toBe(10_000_00);
  });

  it('без фото Z смену не сдать; без строки ККТ — тоже', async () => {
    const lines = revenue();
    const { shiftId } = must(await open(0));
    const noPhoto = [{ ...lines[0], photoFileId: null }, ...lines.slice(1)] as ShiftLineInput[];
    must(await count(shiftId, 50_000_00, noPhoto));
    const a = await submit(shiftId, noPhoto);
    expect(!a.ok && a.error.fields).toMatchObject({ lines: 'cash.err.zPhotoRequired' });
    const b = await submit(shiftId, lines.slice(1));
    expect(!b.ok && b.error.fields).toMatchObject({ lines: 'cash.err.registerMissing' });
  });

  it('сдача без пересчёта закрытия отклоняется; повтор сдачи тем же ключом — тот же итог', async () => {
    const { shiftId } = must(await open(0));
    const early = await submit(shiftId, revenue());
    expect(!early.ok && early.error.fields).toMatchObject({ closingCount: 'cash.err.countRequired' });
    must(await count(shiftId, 50_000_00, revenue()));
    const key = randomUUID();
    must(await submit(shiftId, revenue(), { submitKey: key }));
    const again = await submit(shiftId, revenue(), { submitKey: key });
    expect(again.ok && again.replayed).toBe(true);
    const other = await submit(shiftId, revenue());
    expect(!other.ok && other.error.code).toBe('CONFLICT');
    expect(await db().select().from(shiftLines).where(eq(shiftLines.shiftId, shiftId))).toHaveLength(3);
  });

  it('роль без права и чужая точка не сдают чужую смену', async () => {
    const { shiftId } = must(await open(0));
    for (const ctx of [w.ctx.rest2, w.ctx.purchaser, w.ctx.cashman, w.ctx.ipacc]) {
      const r = await submitShift(ctx, { shiftId, submitKey: randomUUID(), lines: [] });
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
  });
});

describe('слепой пересчёт закрытия (M-17)', () => {
  it('ожидаемая и разница показываются только после записи пересчёта; потом пересчёт не меняется', async () => {
    const { shiftId } = must(await open(10_000_00));
    const before = must(await getShiftForm(w.ctx.rest1, { locationId: w.loc.rest1, businessDate: DAY }));
    expect(before.shifts[0]).toMatchObject({ closingCount: null, expected: null, diff: null });
    const counted = must(await count(shiftId, 60_500_00, revenue()));
    expect(counted).toEqual({ closingCount: 60_500_00, expected: 60_000_00, diff: 500_00 });
    const after = must(await getShiftForm(w.ctx.rest1, { locationId: w.loc.rest1, businessDate: DAY }));
    expect(after.shifts[0]).toMatchObject({ closingCount: 60_500_00, expected: 60_000_00, diff: 500_00 });
    const changed = await count(shiftId, 61_000_00, revenue());
    expect(!changed.ok && changed.error.messageKey).toBe('cash.err.countLocked');
    const same = await count(shiftId, 60_500_00, revenue());
    expect(same.ok).toBe(true);
  });

  it('неверный PIN второго возвращается Result и не записывает пересчёт', async () => {
    const { shiftId } = must(await open(0));
    const bad = await countShiftClose(w.ctx.rest1, { shiftId, closingCount: 1, lines: [], signer: { workerId: w.workers.rest1Worker.id, pin: '0000' } });
    expect(!bad.ok && bad.error.code).toBe('PIN_INVALID');
    const [row] = await db().select().from(shifts).where(eq(shifts.id, shiftId));
    expect(row.closingCount).toBeNull();
  });
});

describe('излишек и недостача (M-18, M-19)', () => {
  it('излишек — «Излишки кассы» (прочий доход), недостачу не гасит', async () => {
    const { shiftId, done } = await runShift(0, 50_300_00, revenue().slice(0, 1));
    expect(must(done)).toMatchObject({ diff: 300_00, shortageId: null });
    expect(await flowSum(shiftId, 'cash_surplus')).toBe(300_00);
  });

  it('недостача до порога — комментарий обязателен и сразу «Недостача кассы» без тревоги', async () => {
    const lines = revenue().slice(0, 1);
    const { shiftId } = must(await open(0));
    must(await count(shiftId, 49_900_00, lines));
    const none = await submit(shiftId, lines);
    expect(!none.ok && none.error.fields).toMatchObject({ diffComment: 'cash.err.diffCommentRequired' });
    must(await submit(shiftId, lines, { diffComment: 'ошибка сдачи' }));
    expect(await flowSum(shiftId, 'shortage_pending')).toBe(-100_00);
    const [s] = await db().select().from(cashShortages);
    expect(s.status).toBe('write_off');
    expect(await alertTypes()).toEqual([]);
  });

  it('недостача выше порога ждёт решения: до него в расходы не входит; «Списать» пишет расход, повтор — CONFLICT', async () => {
    const lines = revenue().slice(0, 1);
    const { shiftId } = await runShift(0, 49_000_00, lines, { diffComment: 'пропали деньги' });
    expect(await alertTypes()).toEqual(['cash_discrepancy']);
    expect(await flowSum(shiftId, 'shortage_write_off')).toBe(0);
    const forbidden = await decideShortage(w.ctx.rest1, { shiftId, decision: 'write_off' });
    expect(!forbidden.ok && forbidden.error.code).toBe('FORBIDDEN');
    must(await decideShortage(w.ctx.chief, { shiftId, decision: 'write_off' }));
    const [shortage] = await db().select().from(cashShortages);
    expect(await flowSum(shortage.id, 'shortage_write_off')).toBe(-1_000_00);
    const again = await decideShortage(w.ctx.admin, { shiftId, decision: 'write_off' });
    expect(!again.ok && again.error.code).toBe('CONFLICT');
  });

  it('карточка отчёта несёт недостачу смены: до решения pending, после — решение', async () => {
    const { shiftId } = await runShift(0, 49_000_00, revenue().slice(0, 1), { diffComment: 'пропали деньги' });
    const [{ reportId }] = await db().select({ reportId: shifts.reportId }).from(shifts).where(eq(shifts.id, shiftId));
    expect(must(await getDailyReport(w.ctx.chief, { id: reportId })).shifts[0].shortage).toMatchObject({ amount: 1_000_00, status: 'pending' });
    must(await decideShortage(w.ctx.chief, { shiftId, decision: 'write_off' }));
    expect(must(await getDailyReport(w.ctx.chief, { id: reportId })).shifts[0].shortage).toMatchObject({ status: 'write_off' });
  });

  it('«Удержать» создаёт долг сотрудника со ссылкой на смену и не пишет расход', async () => {
    const { shiftId } = await runShift(0, 49_000_00, revenue().slice(0, 1), { diffComment: 'недостача' });
    must(await decideShortage(w.ctx.admin, { shiftId, decision: 'deduct', employeeId: pw.official }));
    expect(await db().transaction((tx) => employeeDebtBalance(tx, pw.official))).toBe(1_000_00);
    expect(await db().select().from(moneyMovements).where(eq(moneyMovements.flow, 'shortage_write_off'))).toHaveLength(0);
  });
});

describe('возвраты, расходы, авансы, движения кассы (M-12 – M-16)', () => {
  it('наличный возврат уменьшает кассу и выручку и поднимает cash_refund; карточный — выручку «в пути»', async () => {
    const lines: ShiftLineInput[] = [...revenue(), { kind: 'refund', method: 'cash', amount: 1_500_00, reason: 'не понравилось' },
      { kind: 'refund', method: 'card', terminalId: term, amount: 500_00, reason: 'ошибка' }];
    const { shiftId, done } = await runShift(0, 48_500_00, lines);
    expect(must(done).diff).toBe(0);
    expect(await flowSum(shiftId, 'refund')).toBe(-2_000_00);
    expect(await alertTypes()).toEqual(['cash_refund']);
  });

  it('расход из кассы уменьшает остаток; «в долг» требует поставщика, денег не двигает; от порога нужно фото чека', async () => {
    const cashExpense: ShiftLineInput = { kind: 'expense', articleId: article, payee: 'Хозмаг', amount: 2_000_00, paidBy: 'cash', photoFileId: receipt };
    const debt: ShiftLineInput = { kind: 'expense', articleId: article, payee: 'Мясной двор', amount: 5_000_00, paidBy: 'debt', supplierId: w.suppliers.meatYard, photoFileId: receipt };
    const { shiftId } = must(await open(0));
    const lines = [...revenue(), cashExpense, debt];
    must(await count(shiftId, 48_000_00, lines));
    const noSupplier = await submit(shiftId, [...revenue(), cashExpense, { ...debt, supplierId: null }]);
    expect(!noSupplier.ok && noSupplier.error.fields).toMatchObject({ lines: 'cash.err.supplierRequired' });
    const bigNoPhoto = await submit(shiftId, [...revenue(), { ...cashExpense, amount: 1_000_00, photoFileId: null }]);
    expect(!bigNoPhoto.ok && bigNoPhoto.error.fields).toMatchObject({ lines: 'cash.err.receiptPhotoRequired' });
    must(await submit(shiftId, lines));
    expect(await flowSum(shiftId, 'expense')).toBe(-2_000_00);
    const stored = await db().select().from(shiftLines).where(and(eq(shiftLines.shiftId, shiftId), eq(shiftLines.kind, 'expense')));
    expect(stored.find((l) => l.paidBy === 'debt')?.supplierId).toBe(w.suppliers.meatYard);
  });

  it('движения кассы не попадают в расходы: инкассация — перемещение, учредителю и от учредителя — свои виды', async () => {
    const move = (moveKind: 'encashment' | 'to_founder' | 'from_founder' | 'other_income', amount: number): ShiftLineInput => ({ kind: 'cash_move', moveKind, amount, incomeArticleId: moveKind === 'other_income' ? incomeArticle : null });
    const lines = [...revenue().slice(0, 1), move('encashment', 20_000_00), move('to_founder', 5_000_00), move('from_founder', 1_000_00), move('other_income', 500_00)];
    const { shiftId, done } = await runShift(0, 26_500_00, lines);
    expect(must(done).expected).toBe(26_500_00);
    expect(await flowSum(shiftId, 'founder_payout')).toBe(-5_000_00);
    expect(await flowSum(shiftId, 'founder_deposit')).toBe(1_000_00);
    expect(await flowSum(shiftId, 'expense')).toBe(0);
    expect(await flowSum(shiftId, 'transfer')).toBe(0);
  });
});

describe('прочие движения кассы и «Аренда (доход)» (M-16)', () => {
  const income = (incomeArticleId: string | null): ShiftLineInput => ({ kind: 'cash_move', moveKind: 'other_income', amount: 700_00, incomeArticleId });
  const rejection = async (shiftId: string, line: ShiftLineInput, closing = 50_700_00) => {
    const lines = [...revenue().slice(0, 1), line];
    await count(shiftId, closing, lines);
    const res = await submit(shiftId, lines);
    return !res.ok ? res.error.fields : null;
  };

  it('«Аренда (доход)» в кассе отклоняется — и своя статья аренды, и системная', async () => {
    const { shiftId } = must(await open(0));
    expect(await rejection(shiftId, income(rentArticle))).toMatchObject({ lines: 'cash.err.rentNotInCash' });
    const [system] = await db().select({ id: incomeArticles.id }).from(incomeArticles).where(eq(incomeArticles.systemCode, 'rent_income'));
    expect(await rejection(shiftId, income(system.id))).toMatchObject({ lines: 'cash.err.rentNotInCash' });
  });

  it('прочий доход без статьи или с неизвестной статьёй отклоняется; статья у другого движения не принимается', async () => {
    const { shiftId } = must(await open(0));
    expect(await rejection(shiftId, income(null))).toMatchObject({ lines: 'cash.err.incomeArticleRequired' });
    expect(await rejection(shiftId, income(randomUUID()))).toMatchObject({ lines: 'cash.err.incomeArticleUnknown' });
    expect(await rejection(shiftId, { kind: 'cash_move', moveKind: 'change_in', amount: 100_00, incomeArticleId: incomeArticle }, 50_100_00)).toMatchObject({ lines: 'cash.err.incomeArticleNotAllowed' });
  });

  it('системная статья и статья другой точки в кассе отклоняются, своя принимается (общая — в тесте ниже)', async () => {
    const mk = async (name: string, locationId?: string) => {
      const made = await upsertIncomeArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name, ...(locationId ? { locationId } : {}) });
      if (!made.ok) throw new Error('income article');
      return made.data.id;
    };
    const foreign = await mk('Чужая точка', w.loc.rest2);
    const own = await mk('Своя точка', w.loc.rest1);
    const [system] = await db().select({ id: incomeArticles.id }).from(incomeArticles).where(and(isNotNull(incomeArticles.systemCode), eq(incomeArticles.isRent, false)));
    const { shiftId } = must(await open(0));
    expect(await rejection(shiftId, income(system.id))).toMatchObject({ lines: 'cash.err.incomeArticleNotAllowed' });
    expect(await rejection(shiftId, income(foreign))).toMatchObject({ lines: 'cash.err.incomeArticleNotAllowed' });
    expect(await rejection(shiftId, income(own))).toBeNull();
  });

  it('размен и возврат подотчёта — не доход и не расход; прочий доход пишется по статье', async () => {
    const lines: ShiftLineInput[] = [...revenue().slice(0, 1), { kind: 'cash_move', moveKind: 'change_out', amount: 1_000_00 },
      { kind: 'cash_move', moveKind: 'change_in', amount: 400_00 }, { kind: 'cash_move', moveKind: 'accountable_return', amount: 300_00 }, income(incomeArticle)];
    const { shiftId } = await runShift(0, 50_400_00, lines);
    expect(await flowSum(shiftId, 'expense')).toBe(0);
    expect(await flowSum(shiftId, 'other_income')).toBe(700_00);
    const [row] = await db().select({ articleId: moneyMovements.articleId }).from(moneyMovements).where(and(eq(moneyMovements.sourceId, shiftId), eq(moneyMovements.flow, 'other_income')));
    expect(row.articleId).toBe(incomeArticle);
  });
});

describe('аванс сотруднику (M-14, M-15)', () => {
  const advance = (employeeId: string, amount: number, acknowledged?: boolean): ShiftLineInput => ({ kind: 'advance', employeeId, month: '2026-12', amount, acknowledged });

  it('аванс уменьшает кассу, не расход; выше 50% ожидаемой зарплаты — предупреждение, «согласовано» пропускает', async () => {
    const { shiftId } = must(await open(0));
    const lines = [...revenue().slice(0, 1), advance(pw.official, 40_000_00)];
    must(await count(shiftId, 10_000_00, lines));
    const warned = await submit(shiftId, lines);
    expect(!warned.ok && warned.error).toMatchObject({ messageKey: 'cash.advance.overLimit', meta: { limit: 30_000_00, total: 40_000_00 } });
    const ack = [...revenue().slice(0, 1), advance(pw.official, 40_000_00, true)];
    must(await submit(shiftId, ack));
    expect(await flowSum(shiftId, 'salary_advance')).toBe(-40_000_00);
    expect(await flowSum(shiftId, 'expense')).toBe(0);
    const [raised] = await db().select().from(alerts).where(eq(alerts.type, 'payroll_advance_over_limit'));
    expect(raised.data).toMatchObject({ amount: 40_000_00, limit: 30_000_00, total: 40_000_00, overAmount: 10_000_00, month: '2026-12' });
    expect(raised.dedupeKey).toMatch(/^payroll_advance_over_limit:/);
  });

  it('аванс в пределах порога тревоги не поднимает, «согласовано» без превышения — тоже', async () => {
    const { shiftId } = must(await open(0));
    const lines = [...revenue().slice(0, 1), advance(pw.official, 10_000_00, true)];
    must(await count(shiftId, 40_000_00, lines));
    must(await submit(shiftId, lines));
    expect(await alertTypes()).not.toContain('payroll_advance_over_limit');
  });

  it('порог накопительный: два аванса одному сотруднику за месяц в одной смене, второй выходит за порог', async () => {
    const { shiftId } = must(await open(0));
    const two = [...revenue().slice(0, 1), advance(pw.official, 20_000_00), advance(pw.official, 20_000_00)];
    must(await count(shiftId, 10_000_00, two));
    const warned = await submit(shiftId, two);
    expect(!warned.ok && warned.error).toMatchObject({ messageKey: 'cash.advance.overLimit', meta: { limit: 30_000_00, total: 40_000_00 } });
    must(await submit(shiftId, [...revenue().slice(0, 1), advance(pw.official, 20_000_00), advance(pw.official, 20_000_00, true)]));
    expect((await db().select().from(alerts).where(eq(alerts.type, 'payroll_advance_over_limit')))).toHaveLength(1);
  });

  it('PIN работника подтверждает аванс; неверный PIN возвращает Result; сотрудник без PIN — «без PIN»', async () => {
    await db().update(employees).set({ workerId: w.workers.rest1Worker.id }).where(eq(employees.id, pw.unofficial));
    const { shiftId } = must(await open(0));
    const bad = await confirmAdvancePin(w.ctx.rest1, { shiftId, employeeId: pw.unofficial, pin: '0000' });
    expect(!bad.ok && bad.error.code).toBe('PIN_INVALID');
    must(await confirmAdvancePin(w.ctx.rest1, { shiftId, employeeId: pw.unofficial, pin: REST_WORKER_PIN }));
    const noPin = await confirmAdvancePin(w.ctx.rest1, { shiftId, employeeId: pw.official, pin: REST_WORKER_PIN });
    expect(!noPin.ok && noPin.error.messageKey).toBe('cash.err.noPin');
    const lines = [...revenue().slice(0, 1), advance(pw.unofficial, 1_000_00), advance(pw.official, 5_000_00)];
    must(await count(shiftId, 44_000_00, lines));
    must(await submit(shiftId, lines));
    const stored = await db().select().from(shiftLines).where(and(eq(shiftLines.shiftId, shiftId), eq(shiftLines.kind, 'advance')));
    expect(Object.fromEntries(stored.map((l) => [l.employeeId, l.pinConfirmed]))).toEqual({ [pw.unofficial]: true, [pw.official]: false });
  });

  it('чужому сотруднику аванс не выдать', async () => {
    const { shiftId } = must(await open(0));
    const lines = [...revenue().slice(0, 1), advance(pw.other, 1_000_00)];
    must(await count(shiftId, 49_000_00, lines));
    const r = await submit(shiftId, lines);
    expect(!r.ok && r.error.code).toBe('FORBIDDEN');
  });
});

describe('нерабочая смена и статус отчёта (M-20)', () => {
  it('одна нерабочая смена одиночной точки сдаёт день; повтор ключа не создаёт вторую', async () => {
    const key = randomUUID();
    const input = { idempotencyKey: key, locationId: w.loc.rest1, kind: 'single' as const, businessDate: DAY, reason: 'repair' as const };
    expect(must(await markShiftNotWorked(w.ctx.rest1, input))).toMatchObject({ reportStatus: 'submitted' });
    const again = await markShiftNotWorked(w.ctx.rest1, input);
    expect(again.ok && again.replayed).toBe(true);
    expect(await db().select().from(shifts)).toHaveLength(1);
  });

  it('день из двух смен предварительный, пока не сданы обе; «Что осталось заполнить» называет соседнюю смену', async () => {
    await db().update(locations).set({ shiftMode: 'day_night' }).where(eq(locations.id, w.loc.rest1));
    const day = must(await open(0, { kind: 'day' }));
    must(await count(day.shiftId, 50_000_00, revenue().slice(0, 1)));
    const form = must(await getShiftForm(w.ctx.rest1, { locationId: w.loc.rest1, businessDate: DAY }));
    expect(form.shifts[0].gaps.map((g) => g.key)).toContain('shift:night');
    expect(must(await submit(day.shiftId, revenue().slice(0, 1))).reportStatus).toBe('draft');
    must(await markShiftNotWorked(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, kind: 'night', businessDate: DAY, reason: 'day_off' }));
    const card = must(await getDailyReport(w.ctx.chief, { id: day.reportId }));
    expect(card).toMatchObject({ status: 'submitted', preliminary: false, totals: { revenue: 50_000_00 } });
  });

  it('карточку отчёта видят управляющий точки и гл. бухгалтер; чужая точка — нет', async () => {
    const { shiftId } = await runShift(0, 50_000_00, revenue().slice(0, 1));
    const [{ reportId }] = await db().select({ reportId: shifts.reportId }).from(shifts).where(eq(shifts.id, shiftId));
    expect((await getDailyReport(w.ctx.rest1, { id: reportId })).ok).toBe(true);
    expect((await getDailyReport(w.ctx.chief, { id: reportId })).ok).toBe(true);
    const foreign = await getDailyReport(w.ctx.rest2, { id: reportId });
    expect(!foreign.ok && foreign.error.code).toBe('NOT_FOUND');
  });
});

describe('источник задач cash.report_due и выручка для чужих отчётов', () => {
  it('вчера и сегодня точки в задачах, пока отчёт не сдан; после сдачи сегодняшний уходит; count = длине list', async () => {
    const list = await reportDueRows(w.ctx.rest1);
    expect(list.map((r) => r.titleValues?.date)).toEqual(['2026-12-03', DAY]);
    expect(list[0].overdue).toBe(true);
    expect(list[1].overdue).toBe(false);
    await runShift(0, 50_000_00, revenue().slice(0, 1));
    expect((await reportDueRows(w.ctx.rest1)).map((r) => r.titleValues?.date)).toEqual(['2026-12-03']);
    expect(await reportDueRows(w.ctx.purchaser)).toEqual([]);
  });

  it('revenueSql считает выручку сданных отчётов: наличные + карта + доставка − возвраты', async () => {
    await runShift(0, 48_500_00, [...revenue(), { kind: 'refund', method: 'cash', amount: 1_500_00, reason: 'тест' }]);
    const rows = await db().execute(sql`select * from ${revenueSql('rev')} where rev.location_id = ${w.loc.rest1}`);
    expect(rows.rows[0]).toMatchObject({ business_date: DAY, cash: '5000000', card: '10000000', delivery: '2000000', refunds: '150000', revenue: '16850000' });
  });
});

describe('фото Z и чека, строки после пересчёта', () => {
  it('фото Z принимается только с назначением z_report, фото чека — только receipt', async () => {
    const lines = revenue();
    const { shiftId } = must(await open(0));
    must(await count(shiftId, 50_000_00, lines));
    const asReceipt = await submit(shiftId, [{ ...lines[0], photoFileId: receipt } as ShiftLineInput, ...lines.slice(1)]);
    expect(!asReceipt.ok && asReceipt.error.fields).toMatchObject({ lines: 'cash.err.zPhotoPurpose' });
    const expense: ShiftLineInput = { kind: 'expense', articleId: article, payee: 'Хозмаг', amount: 2_000_00, paidBy: 'cash', photoFileId: photo };
    const zAsReceipt = await submit(shiftId, [...lines, expense]);
    expect(!zAsReceipt.ok && zAsReceipt.error.fields).toMatchObject({ lines: 'cash.err.receiptPhotoPurpose' });
  });

  it('новый файл смены — только своя загрузка: чужой чек закупки (receipt) и чужое фото Z по id — VALIDATION', async () => {
    const lines = revenue();
    const { shiftId } = must(await open(0));
    must(await count(shiftId, 48_000_00, lines));
    const purchaseReceipt = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const expense: ShiftLineInput = { kind: 'expense', articleId: article, payee: 'Хозмаг', amount: 2_000_00, paidBy: 'cash', photoFileId: purchaseReceipt };
    const foreignReceipt = await submit(shiftId, [...lines, expense]);
    expect(foreignReceipt).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { lines: 'cash.err.photoUnknown' } } });
    const adminZ = await fakePhoto(w.ctx.admin, { purpose: 'z_report' });
    const foreignZ = await submit(shiftId, [{ ...lines[0], photoFileId: adminZ } as ShiftLineInput, ...lines.slice(1), { ...expense, photoFileId: receipt }]);
    expect(foreignZ).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { lines: 'cash.err.photoUnknown' } } });
  });

  it('свой PDF Z и свой PDF чека (R48) смена принимает: правило «свои файлы» не требует картинки', async () => {
    const pdf = (purpose: 'z_report' | 'receipt') => storePhoto(w.ctx.rest1, { idempotencyKey: randomUUID(), purpose, mimeType: 'application/pdf',
      bytes: new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(32)])), exifTakenAt: null, fileModifiedAt: null });
    const zPdf = must(await pdf('z_report')).fileId;
    const receiptPdf = must(await pdf('receipt')).fileId;
    const lines = [{ ...revenue()[0], photoFileId: zPdf } as ShiftLineInput, ...revenue().slice(1),
      { kind: 'expense', articleId: article, payee: 'Хозмаг', amount: 2_000_00, paidBy: 'cash', photoFileId: receiptPdf } as ShiftLineInput];
    const { done } = await runShift(0, 48_000_00, lines);
    expect(must(done).diff).toBe(0);
  });

  it('правка сданной смены с прежними файлами (фото Z и чек загрузил управляющий) проходит и у учредителя; новый чужой файл — нет', async () => {
    const expense: ShiftLineInput = { kind: 'expense', articleId: article, payee: 'Хозмаг', amount: 2_000_00, paidBy: 'cash', photoFileId: receipt };
    const { shiftId, done } = await runShift(0, 48_000_00, [...revenue(), expense]);
    must(done);
    const card = { ...revenue()[2], amount: 21_000_00 } as ShiftLineInput;
    const revised = await reviseReport(w.ctx.admin, { idempotencyKey: randomUUID(), shiftId, reason: 'сверил доставку', lines: [...revenue().slice(0, 2), card, expense] });
    expect(must(revised).revision).toBe(2);
    const purchaseReceipt = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const foreign = await reviseReport(w.ctx.admin, { idempotencyKey: randomUUID(), shiftId, reason: 'подменил чек', lines: [...revenue(), { ...expense, photoFileId: purchaseReceipt }] });
    expect(foreign).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { lines: 'cash.err.photoUnknown' } } });
  });

  it('строки изменились после пересчёта: недостача не прячется, тревога помечена linesChangedAfterCount', async () => {
    const lines = revenue().slice(0, 1);
    const { shiftId } = must(await open(0));
    must(await count(shiftId, 49_000_00, lines)); // недостача 1000
    const hide: ShiftLineInput = { kind: 'expense', articleId: article, payee: 'Хозмаг', amount: 1_000_00, paidBy: 'cash', photoFileId: receipt };
    const done = must(await submit(shiftId, [...lines, hide], { diffComment: 'x' }));
    expect(done.diff).toBe(0);
    const [gap] = await db().select().from(alerts).where(eq(alerts.dedupeKey, `shift_gap:${shiftId}:lines`));
    expect(gap.data).toMatchObject({ linesChangedAfterCount: true, diff: 0 });
  });

  it('строки не менялись — отметки нет', async () => {
    await runShift(0, 50_000_00, revenue().slice(0, 1));
    expect(await alertTypes()).toEqual([]);
  });
});

describe('смена после сдачи: база держит статус, ожидаемое и разницу (таск 34, ревью 08)', () => {
  const RESTRICT = { cause: { code: '23001' } };

  it('статус не откатывается и не меняется иначе как open → submitted; нерабочая смена статус не меняет', async () => {
    const { shiftId } = await runShift(10_000_00, 60_000_00, revenue());
    await expect(db().update(shifts).set({ status: 'open' }).where(eq(shifts.id, shiftId))).rejects.toMatchObject(RESTRICT);
    await expect(db().update(shifts).set({ status: 'not_worked' }).where(eq(shifts.id, shiftId))).rejects.toMatchObject(RESTRICT);
    const [row] = await db().select({ status: shifts.status }).from(shifts).where(eq(shifts.id, shiftId));
    expect(row.status).toBe('submitted');
  });

  it('ожидаемое и разница после сдачи не меняются запросом, а исправлением (ревизия +1) — меняются', async () => {
    const { shiftId } = await runShift(10_000_00, 60_000_00, revenue());
    await expect(db().update(shifts).set({ expectedClosing: 1 }).where(eq(shifts.id, shiftId))).rejects.toMatchObject(RESTRICT);
    await expect(db().update(shifts).set({ diff: 777 }).where(eq(shifts.id, shiftId))).rejects.toMatchObject(RESTRICT);
    await db().update(shifts).set({ currentRevision: sql`${shifts.currentRevision} + 1`, expectedClosing: 5, diff: 6 }).where(eq(shifts.id, shiftId));
    const [row] = await db().select({ expected: shifts.expectedClosing, diff: shifts.diff }).from(shifts).where(eq(shifts.id, shiftId));
    expect(row).toEqual({ expected: 5, diff: 6 });
  });
});
