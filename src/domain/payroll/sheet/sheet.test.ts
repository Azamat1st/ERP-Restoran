import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { moneyMovements, payrollAdjustments, payrollSheetLines, viewLog } from '@/db/schema';
import { ensurePlace } from '@/domain/money';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import type { Id } from '@/domain/platform/types';
import ExcelJS from 'exceljs';
import { neutralizeFormula } from './export';
import { sheetTaskRows } from './sources';
import { addEmployeeDebt, decideEmployeeRequest, recordTimesheet, submitEmployee } from '../index';
import { addAdjustment, calcPayrollLine, decideAdjustment, exportPayrollSheet, getMonthCheck, listPendingAdjustments, getPayrollScreen, payrollHomeTile, setSheetStatus, type SheetScreen } from './index';

let w: World;
const viewLogCount = async (): Promise<number> => (await getDb().select().from(viewLog)).length;
const MONTH = '2026-12';
const NOV20 = new Date('2026-11-20T07:00:00Z');
const DEC20 = new Date('2026-12-20T07:00:00Z');

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};
const hire = async (a: { name: string; phone: string; locationId: Id; kind: 'monthly' | 'day' | 'piece'; amount: number; employment?: 'official' | 'unofficial'; ip?: Id }) => {
  const sent = must(await submitEmployee(w.ctx.chief, { idempotencyKey: randomUUID(), fullName: a.name, phone: a.phone, position: 'Повар', employment: a.employment ?? 'unofficial',
    locationId: a.locationId, employerLegalEntityId: a.ip ?? null, hireDate: '2026-11-01', rate: { kind: a.kind, amount: a.amount, effectiveFrom: '2026-11-01' } }));
  must(await decideEmployeeRequest(w.ctx.admin, { requestId: sent.requestId, decision: 'approve' }));
  return sent.employeeId;
};
const work = async (ctx: World['ctx']['rest1'], locationId: Id, date: string, entries: { employeeId: Id; shifts: number; hours: number; pieces?: number }[]) =>
  must(await recordTimesheet(ctx, { idempotencyKey: randomUUID(), locationId, workDate: date, entries }));
const advance = async (employeeId: Id, locationId: Id, amount: number) => {
  await getDb().transaction(async (tx) => {
    const placeId = await ensurePlace(tx, { kind: 'point_till', locationId }, DEC20);
    await tx.insert(moneyMovements).values({ sourceKind: 'shift', sourceId: randomUUID(), revision: 1, placeId, amountDelta: -amount, flow: 'salary_advance', locationId,
      employeeId, payrollMonth: MONTH, businessDate: '2026-12-05', at: DEC20 });
  });
};

/** Образец «Зарплатного проекта» (M-68): 18 сотрудников, начислено 467 862,30, авансы 168 000, зачёт 3 454,55. */
async function sampleWorld() {
  w.setNow(NOV20);
  const karimov = await hire({ name: 'Алексей Каримов', phone: '+7 900 100-00-01', locationId: w.loc.rest1, kind: 'monthly', amount: 90_000_00 });
  const dayRest1: Id[] = []; const dayRest2: Id[] = [];
  for (let i = 0; i < 8; i += 1) dayRest1.push(await hire({ name: `[демо] Повар ${i + 1}`, phone: `+7 900 200-00-0${i + 1}`, locationId: w.loc.rest1, kind: 'day', amount: 1_500_00 }));
  for (let i = 0; i < 8; i += 1) dayRest2.push(await hire({ name: `[демо] Повар ${i + 9}`, phone: `+7 900 300-00-0${i + 1}`, locationId: w.loc.rest2, kind: 'day', amount: 1_500_00 }));
  const piece = await hire({ name: '[демо] Сдельщик', phone: '+7 900 400-00-01', locationId: w.loc.rest2, kind: 'piece', amount: 40_881_55 });
  await addEmployeeDebt(w.ctx.chief, { idempotencyKey: randomUUID(), employeeId: karimov, kind: 'shortage', amount: 8_000_00, comment: 'недостача' });
  w.setNow(DEC20);
  for (let d = 1; d <= 10; d += 1) {
    const date = `2026-12-${String(d).padStart(2, '0')}`;
    await work(w.ctx.rest1, w.loc.rest1, date, [...dayRest1.map((employeeId) => ({ employeeId, shifts: 1, hours: 8 })), ...(d <= 5 ? [{ employeeId: karimov, shifts: 1, hours: 8 }] : [])]);
    await work(w.ctx.rest2, w.loc.rest2, date, [...dayRest2.map((employeeId) => ({ employeeId, shifts: 1, hours: 8 })), ...(d === 1 ? [{ employeeId: piece, shifts: 1, hours: 8, pieces: 5 }] : [])]);
  }
  must(await addAdjustment(w.ctx.chief, { idempotencyKey: randomUUID(), employeeId: karimov, month: MONTH, kind: 'bonus', amount: 3_000_00, reason: 'за открытие' }));
  await advance(karimov, w.loc.rest1, 20_000_00);
  await advance(piece, w.loc.rest2, 148_000_00);
  return { karimov, piece };
}
const screen = async (ctx: World['ctx']['chief'], input: Parameters<typeof getPayrollScreen>[1] = { month: MONTH }): Promise<SheetScreen> => must(await getPayrollScreen(ctx, input));

beforeEach(async () => { await resetDb(); w = await makeWorld(); });

describe('числа образца (M-68, M-77)', () => {
  // С доской поле за полем сверяется только строка Каримова; ставка сдельщика и аванс 148 000 — подгонка: их подобрали так, чтобы итоги
  // (начислено 467 862,30, авансы 168 000, «осталось выдать» 296 407,75) сошлись с доской, у доски остальных 17 строк нет.
  it('строка Каримова, итоги точек и плитки совпадают с доской', async () => {
    const { karimov } = await sampleWorld();
    const s = await screen(w.ctx.chief);
    const row = s.rows.find((r) => r.employeeId === karimov);
    expect(row).toMatchObject({ view: 'full', workedDays: 5, normDays: 22, accrued: 23_454_55, advances: 20_000_00, cardPlanned: 0, paid: 0, debtStart: 8_000_00, offset: 3_454_55, carry: 4_545_45, toPay: 0 });
    expect(row?.view === 'full' && row.adjustments.map((a) => [a.kind, a.amount, a.reason])).toEqual([['bonus', 3_000_00, 'за открытие']]);
    expect(s.tiles).toEqual({ view: 'full', accrued: 467_862_30, advances: 168_000_00, paid: 0, remaining: 296_407_75, carry: 4_545_45, counted: 18, total: 18 });
    expect(s.groups.map((g) => g.tiles.view === 'full' && g.tiles.remaining).reduce((a, b) => Number(a) + Number(b), 0)).toBe(296_407_75);
    expect(s.groups).toHaveLength(2);
  });

  it('плитка главной равна «Осталось выдать» экрана по всем точкам', async () => {
    await sampleWorld();
    const tile = must(await payrollHomeTile(w.ctx.admin));
    expect(tile).toEqual({ month: MONTH, remaining: 296_407_75, carryOver: 4_545_45 });
    expect(must(await payrollHomeTile(w.ctx.chief))).toEqual(tile);
    expect((await screen(w.ctx.admin)).tiles).toMatchObject({ remaining: tile?.remaining, carry: tile?.carryOver });
    for (const ctx of [w.ctx.rest1, w.ctx.ipacc, w.ctx.purchaser, w.ctx.cashman]) expect(must(await payrollHomeTile(ctx))).toBeNull();
  });

  it('формула: зачёт не больше остатка и доли у официального; к выдаче может уйти в минус при переплате', () => {
    const base = { segments: [], adjustments: [{ kind: 'bonus' as const, amount: 100_000 }], advances: 0, paid: 0, debtStart: 80_000, newDebts: 0, isOfficial: true, officialOffsetMaxPct: 20, cardPlanned: 0 };
    expect(calcPayrollLine(base)).toMatchObject({ accrued: 100_000, offset: 20_000, toPay: 80_000, carry: 60_000 });
    expect(calcPayrollLine({ ...base, isOfficial: false })).toMatchObject({ offset: 80_000, toPay: 20_000, carry: 0 });
    expect(calcPayrollLine({ ...base, isOfficial: false, advances: 150_000 })).toMatchObject({ offset: 0, toPay: -50_000, carry: 80_000 });
  });

  it('открытие ведомости пишется в view_log; плитка главной не пишет', async () => {
    await sampleWorld();
    const before = await viewLogCount();
    await screen(w.ctx.chief);
    expect(await viewLogCount()).toBe(before + 1);
    must(await payrollHomeTile(w.ctx.chief));
    expect(await viewLogCount()).toBe(before + 1);
  });
});

describe('проекции по ролям (M.3.8)', () => {
  it('управляющий видит только свою точку и только авансы, долги, к выдаче; чужая точка — FORBIDDEN', async () => {
    const { karimov } = await sampleWorld();
    const s = await screen(w.ctx.rest1);
    expect(s.view).toBe('to_pay');
    expect(new Set(s.rows.map((r) => r.locationId))).toEqual(new Set([w.loc.rest1]));
    const row = s.rows.find((r) => r.employeeId === karimov) as Record<string, unknown>;
    expect(Object.keys(row).sort()).toEqual(['advances', 'carry', 'debtStart', 'employeeId', 'fullName', 'locationId', 'normDays', 'offset', 'position', 'toPay', 'view', 'workedDays']);
    expect(JSON.stringify(s)).not.toMatch(/accrued|rateLabel|cardPlanned|cashPart|adjustments/);
    expect(s.tiles).toEqual({ view: 'to_pay', advances: 20_000_00, remaining: 0 + 8 * 15_000_00, total: 9 });
    const foreign = await getPayrollScreen(w.ctx.rest1, { month: MONTH, place: w.loc.rest2 });
    expect(!foreign.ok && foreign.error.code).toBe('FORBIDDEN');
  });

  it('бухгалтер по ИП видит только официальных своих ИП и только карту; чужое ИП и неофициальные — пусто', async () => {
    await hire({ name: '[демо] Официальный ИП-1', phone: '+7 900 500-00-01', locationId: w.loc.rest1, kind: 'monthly', amount: 60_000_00, employment: 'official', ip: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 });
    await hire({ name: '[демо] Неофициальный', phone: '+7 900 500-00-02', locationId: w.loc.rest1, kind: 'day', amount: 2_000_00 });
    w.setNow(DEC20);
    const mine = await screen(w.ctx.ipacc);
    expect(mine.view).toBe('official');
    expect(mine.rows.map((r) => r.fullName)).toEqual(['[демо] Официальный ИП-1']);
    expect(Object.keys(mine.rows[0]).sort()).toEqual(['advancesCard', 'cardPaid', 'cardPlanned', 'employeeId', 'employerLegalEntityId', 'fullName', 'locationId', 'normDays', 'position', 'view', 'workedDays']);
    expect(JSON.stringify(mine)).not.toMatch(/accrued|toPay|cashPart|debtStart|rateLabel/);
    expect((await screen(w.ctx.ipacc2)).rows).toEqual([]);
    const exported = must(await exportPayrollSheet(w.ctx.ipacc, { month: MONTH, format: 'csv', t: (k) => k, locationNames: new Map() }));
    const header = new TextDecoder().decode(exported.bytes).split('\r\n')[0];
    expect(header).not.toMatch(/accrued|toPay|cash\b|debtStart|advances;/);
    expect(header).toMatch(/card/);
  });

  it('прочие роли — FORBIDDEN на экране, проверке месяца, выгрузке и смене статуса', async () => {
    await sampleWorld();
    for (const ctx of [w.ctx.purchaser, w.ctx.cashman, w.ctx.warehouse]) {
      const r = await getPayrollScreen(ctx, { month: MONTH });
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
      expect((await getMonthCheck(ctx, MONTH)).ok).toBe(false);
    }
    for (const ctx of [w.ctx.rest1, w.ctx.ipacc, w.ctx.purchaser]) {
      const r = await setSheetStatus(ctx, { locationId: w.loc.rest1, month: MONTH, to: 'checked', expectedRevision: 0 });
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
      expect((await getMonthCheck(ctx, MONTH)).ok).toBe(false);
    }
  });
});

describe('статусы ведомости (M-78)', () => {
  const set = (ctx: World['ctx']['chief'], to: 'checked' | 'approved' | 'draft' | 'closed', expectedRevision: number, reason?: string) =>
    setSheetStatus(ctx, { locationId: w.loc.rest1, month: MONTH, to, expectedRevision, reason });

  it('Черновик → Проверено (гл. бухгалтер) → Утверждено (учредитель); перескок, чужая роль и устаревшая ревизия отказывают', async () => {
    await sampleWorld();
    expect((await set(w.ctx.chief, 'approved', 0)).ok).toBe(false);
    const stale = await set(w.ctx.chief, 'checked', 3);
    expect(!stale.ok && stale.error.code).toBe('CONFLICT');
    expect(must(await set(w.ctx.chief, 'checked', 0))).toEqual({ status: 'checked', revision: 1 });
    const byChief = await set(w.ctx.chief, 'approved', 1);
    expect(!byChief.ok && byChief.error.code).toBe('FORBIDDEN');
    expect(must(await set(w.ctx.admin, 'approved', 1))).toEqual({ status: 'approved', revision: 2 });
    expect((await screen(w.ctx.chief)).groups.find((g) => g.locationId === w.loc.rest1)).toMatchObject({ status: 'approved', revision: 2 });
    const lines = await getDb().select().from(payrollSheetLines);
    expect(new Set(lines.map((l) => `${l.revision}:${l.status}`))).toEqual(new Set(['1:checked', '2:approved']));
  });

  it('правка утверждённой — только новой записью с причиной: «Черновик», ревизия +1, старые снимки целы', async () => {
    const { karimov } = await sampleWorld();
    must(await set(w.ctx.chief, 'checked', 0)); must(await set(w.ctx.admin, 'approved', 1));
    const noReason = await addAdjustment(w.ctx.chief, { idempotencyKey: randomUUID(), employeeId: karimov, month: MONTH, kind: 'fine', amount: 500_00, reason: ' ' });
    expect(!noReason.ok && noReason.error.code).toBe('VALIDATION');
    must(await addAdjustment(w.ctx.chief, { idempotencyKey: randomUUID(), employeeId: karimov, month: MONTH, kind: 'fine', amount: 500_00, reason: 'бой посуды' }));
    expect((await screen(w.ctx.chief)).groups.find((g) => g.locationId === w.loc.rest1)).toMatchObject({ status: 'draft', revision: 3 });
    const lines = await getDb().select().from(payrollSheetLines);
    expect(lines.filter((l) => l.status === 'approved')).not.toHaveLength(0);
    expect(lines.find((l) => l.revision === 3)?.reason).toBe('бой посуды');
    await expect(getDb().update(payrollSheetLines).set({ accrued: 1 }).where(eq(payrollSheetLines.revision, 2))).rejects.toThrow();
  });

  it('вернуть в «Черновик» без причины нельзя; утвердить после тихого изменения данных нельзя', async () => {
    const { karimov } = await sampleWorld();
    must(await set(w.ctx.chief, 'checked', 0));
    const back = await set(w.ctx.chief, 'draft', 1);
    expect(!back.ok && back.error.code).toBe('VALIDATION');
    await advance(karimov, w.loc.rest1, 1_00);
    const late = await set(w.ctx.admin, 'approved', 1);
    expect(!late.ok && late.error.messageKey).toBe('payroll.err.sheetChanged');
    const check = must(await getMonthCheck(w.ctx.chief, MONTH)).find((r) => r.locationId === w.loc.rest1);
    expect(check?.blockers.map((b) => b.code)).toEqual(expect.arrayContaining(['timesheet_open', 'changed_since_check']));
  });
});

describe('премии, штрафы, удержания (M-75)', () => {
  it('ниже порога действует сразу; от порога — гл. бухгалтер проверяет, учредитель утверждает; отказ не начисляет', async () => {
    const { karimov } = await sampleWorld();
    const karimovAccrued = async () => (await screen(w.ctx.chief)).rows.find((r) => r.employeeId === karimov && r.view === 'full') as { accrued: number };
    const big = must(await addAdjustment(w.ctx.rest1, { idempotencyKey: randomUUID(), employeeId: karimov, month: MONTH, kind: 'bonus', amount: 10_000_00, reason: 'за аврал' }));
    expect(big.status).toBe('pending');
    expect((await karimovAccrued()).accrued).toBe(23_454_55);
    const wrongStep = await decideAdjustment(w.ctx.admin, { adjustmentId: big.adjustmentId, step: 'approve', decision: 'approved' });
    expect(wrongStep.ok).toBe(false);
    expect(must(await decideAdjustment(w.ctx.chief, { adjustmentId: big.adjustmentId, step: 'check', decision: 'approved' })).status).toBe('pending');
    expect(must(await decideAdjustment(w.ctx.admin, { adjustmentId: big.adjustmentId, step: 'approve', decision: 'approved' })).status).toBe('active');
    expect((await karimovAccrued()).accrued).toBe(33_454_55);
    const refused = must(await addAdjustment(w.ctx.rest1, { idempotencyKey: randomUUID(), employeeId: karimov, month: MONTH, kind: 'fine', amount: 20_000_00, reason: 'спор' }));
    must(await decideAdjustment(w.ctx.chief, { adjustmentId: refused.adjustmentId, step: 'check', decision: 'rejected' }));
    expect((await karimovAccrued()).accrued).toBe(33_454_55);
  });

  it('штраф уменьшает начисленное; управляющий — только своя точка и только четыре вида; повтор ключа — прежняя запись', async () => {
    const { karimov, piece } = await sampleWorld();
    const key = randomUUID();
    const first = must(await addAdjustment(w.ctx.rest1, { idempotencyKey: key, employeeId: karimov, month: MONTH, kind: 'fine', amount: 400_00, reason: 'опоздание' }));
    expect(first.status).toBe('active');
    const again = await addAdjustment(w.ctx.rest1, { idempotencyKey: key, employeeId: karimov, month: MONTH, kind: 'fine', amount: 400_00, reason: 'опоздание' });
    expect(again).toMatchObject({ ok: true, replayed: true, data: { adjustmentId: first.adjustmentId } });
    const stolen = await addAdjustment(w.ctx.rest2, { idempotencyKey: key, employeeId: piece, month: MONTH, kind: 'fine', amount: 100, reason: 'х' });
    expect(!stolen.ok && stolen.error.code).toBe('CONFLICT');
    const row = (await screen(w.ctx.chief)).rows.find((r) => r.employeeId === karimov);
    expect(row?.view === 'full' && row.accrued).toBe(23_054_55);
    for (const input of [{ employeeId: piece, kind: 'bonus' as const }, { employeeId: karimov, kind: 'correction' as const }]) {
      const r = await addAdjustment(w.ctx.rest1, { idempotencyKey: randomUUID(), month: MONTH, amount: 100, reason: 'х', ...input });
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
    const other = await addAdjustment(w.ctx.purchaser, { idempotencyKey: randomUUID(), employeeId: karimov, month: MONTH, kind: 'bonus', amount: 100, reason: 'х' });
    expect(!other.ok && other.error.code).toBe('FORBIDDEN');
  });
});

describe('задачи (payroll.sheet)', () => {
  it('учредитель получает «Утвердить» по проверенной ведомости; число равно строкам списка', async () => {
    await sampleWorld();
    expect(await sheetTaskRows(w.ctx.admin)).toHaveLength(0);
    must(await setSheetStatus(w.ctx.chief, { locationId: w.loc.rest1, month: MONTH, to: 'checked', expectedRevision: 0 }));
    const rows = await sheetTaskRows(w.ctx.admin);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ titleKey: 'payroll.sheet.task.approve', href: '/a/payroll?tab=sheet&month=2026-12' });
    expect(await sheetTaskRows(w.ctx.rest1)).toEqual([]);
  });
});

describe('корректировка выше порога: шаги и «Задачи» (M-75)', () => {
  const big = async (ctx: World['ctx']['rest1'], employeeId: Id) =>
    must(await addAdjustment(ctx, { idempotencyKey: randomUUID(), employeeId, month: MONTH, kind: 'bonus', amount: 10_000_00, reason: 'за аврал' }));

  it('шаг видят и делают те, у кого он по can(): проверку — гл. бухгалтер и учредитель вместо него, утверждение — только учредитель; строка «Задач» равна списку', async () => {
    const { karimov } = await sampleWorld();
    const a = await big(w.ctx.rest1, karimov);
    const mine = async (ctx: World['ctx']['chief']) => (await sheetTaskRows(ctx)).filter((r) => r.id.startsWith('payroll.sheet:adjustment:'));
    expect((await mine(w.ctx.chief)).map((r) => [r.titleKey, r.titleValues])).toEqual([['payroll.sheet.task.adjustCheck', { employee: 'Алексей Каримов', month: MONTH }]]);
    expect((await mine(w.ctx.admin)).map((r) => r.titleKey)).toEqual(['payroll.sheet.task.adjustCheck']); // учредитель замещает проверку (M-2)
    expect(must(await listPendingAdjustments(w.ctx.admin, MONTH)).map((p) => [p.step, p.canDecide])).toEqual([['check', true]]);
    must(await decideAdjustment(w.ctx.chief, { adjustmentId: a.adjustmentId, step: 'check', decision: 'approved' }));
    expect(await mine(w.ctx.chief)).toEqual([]);
    expect((await mine(w.ctx.admin)).map((r) => r.titleKey)).toEqual(['payroll.sheet.task.adjustApprove']);
    must(await decideAdjustment(w.ctx.admin, { adjustmentId: a.adjustmentId, step: 'approve', decision: 'approved' }));
    expect(must(await listPendingAdjustments(w.ctx.admin))).toEqual([]);
    for (const ctx of [w.ctx.rest1, w.ctx.ipacc, w.ctx.purchaser]) expect((await listPendingAdjustments(ctx)).ok).toBe(false);
  });

  it('автор своего утверждения его не делает: учредитель-автор не утверждает, проверка гл. бухгалтером не помогает', async () => {
    const { karimov } = await sampleWorld();
    const a = must(await addAdjustment(w.ctx.admin, { idempotencyKey: randomUUID(), employeeId: karimov, month: MONTH, kind: 'bonus', amount: 10_000_00, reason: 'моя премия' }));
    expect(a.status).toBe('pending');
    must(await decideAdjustment(w.ctx.chief, { adjustmentId: a.adjustmentId, step: 'check', decision: 'approved' }));
    expect(must(await listPendingAdjustments(w.ctx.admin)).map((p) => [p.step, p.canDecide])).toEqual([['approve', false]]);
    const own = await decideAdjustment(w.ctx.admin, { adjustmentId: a.adjustmentId, step: 'approve', decision: 'approved' });
    expect(!own.ok && own.error.code).toBe('FORBIDDEN');
    expect(must(await decideAdjustment(w.ctx.admin2, { adjustmentId: a.adjustmentId, step: 'approve', decision: 'approved' })).status).toBe('active');
  });
});

describe('выгрузка: защита от формул, фильтры экрана, колонки по ролям', () => {
  const header = (csv: Uint8Array) => new TextDecoder().decode(csv).replace(/^\uFEFF/, '').split('\r\n')[0];

  it('ячейка, начинающаяся с = + - @ tab CR, получает апостроф; числа не трогаем', () => {
    for (const c of ['=1+1', '+7 900', '-x', '@SUM(A1)', '\tтаб', '\rcr']) expect(neutralizeFormula(c)).toBe(`'${c}`);
    expect(neutralizeFormula('Повар')).toBe('Повар');
  });

  it('имя-формула уходит в CSV и xlsx с апострофом', async () => {
    await sampleWorld();
    await hire({ name: '=HYPERLINK("http://x")', phone: '+7 900 500-00-01', locationId: w.loc.rest1, kind: 'day', amount: 1_000_00 });
    const base = { month: MONTH, t: (k: string) => k, locationNames: new Map<Id, string>() };
    const csv = new TextDecoder().decode(must(await exportPayrollSheet(w.ctx.chief, { ...base, format: 'csv' })).bytes);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(must(await exportPayrollSheet(w.ctx.chief, { ...base, format: 'xlsx' })).bytes as unknown as ArrayBuffer);
    const names = wb.worksheets[0].getColumn(1).values as unknown[];
    expect(names).toContain(`'=HYPERLINK("http://x")`);
  });

  it('файл берёт те же фильтры, что экран: поиск и оформление сужают строки', async () => {
    await sampleWorld();
    const base = { month: MONTH, format: 'csv' as const, t: (k: string) => k, locationNames: new Map<Id, string>() };
    const lines = async (extra: object) => new TextDecoder().decode(must(await exportPayrollSheet(w.ctx.chief, { ...base, ...extra })).bytes).trim().split('\r\n').length - 1;
    const all = await lines({});
    expect(all).toBe(18);
    expect(await lines({ search: 'Каримов' })).toBe(1);
    expect(await lines({ employment: 'official' })).toBe(0);
    expect(await lines({ place: w.loc.rest1 })).toBe(9);
  });

  it('заголовок для управляющего (to_pay), для бухгалтера по ИП (official) и в xlsx — без лишних колонок', async () => {
    await sampleWorld();
    const base = { month: MONTH, t: (k: string) => k, locationNames: new Map<Id, string>() };
    const toPay = header(must(await exportPayrollSheet(w.ctx.rest1, { ...base, format: 'csv' })).bytes);
    expect(toPay.split(';')).toEqual(['payroll.sheet.col.employee', 'payroll.sheet.col.position', 'payroll.sheet.col.point', 'payroll.sheet.col.worked', 'payroll.sheet.col.advances',
      'payroll.sheet.col.debtStart', 'payroll.sheet.col.carry', 'payroll.sheet.col.toPay']);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(must(await exportPayrollSheet(w.ctx.ipacc, { ...base, format: 'xlsx' })).bytes as unknown as ArrayBuffer);
    const head = (wb.worksheets[0].getRow(1).values as string[]).filter(Boolean).join(';');
    expect(head).toMatch(/card/);
    expect(head).not.toMatch(/accrued|toPay|cash\b|debtStart|advances;|position/);
    const wbPay = new ExcelJS.Workbook();
    await wbPay.xlsx.load(must(await exportPayrollSheet(w.ctx.rest1, { ...base, format: 'xlsx' })).bytes as unknown as ArrayBuffer);
    expect((wbPay.worksheets[0].getRow(1).values as string[]).filter(Boolean)).toEqual(toPay.split(';'));
  });
});

describe('поправки ведомости: база держит сумму, вид, автора, сотрудника и месяц (таск 34, ревью 12)', () => {
  const RESTRICT = { cause: { code: '23001' } };

  it('UPDATE запрещённого поля и возврат статуса назад — ошибка базы; DELETE — тоже', async () => {
    await sampleWorld();
    const db = getDb();
    const [row] = await db.select().from(payrollAdjustments);
    for (const patch of [{ amount: 1 }, { kind: 'fine' as const }, { authorUserId: w.ctx.admin.actor.userId }, { employeeId: randomUUID() }, { month: '2026-11' }, { reason: 'иначе' }]) {
      await expect(db.update(payrollAdjustments).set(patch).where(eq(payrollAdjustments.id, row.id))).rejects.toMatchObject(RESTRICT);
    }
    await expect(db.update(payrollAdjustments).set({ status: 'pending' }).where(eq(payrollAdjustments.id, row.id))).rejects.toMatchObject(RESTRICT);
    await expect(db.delete(payrollAdjustments).where(eq(payrollAdjustments.id, row.id))).rejects.toMatchObject(RESTRICT);
    const [after] = await db.select().from(payrollAdjustments).where(eq(payrollAdjustments.id, row.id));
    expect(after).toEqual(row);
  });
});
