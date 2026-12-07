import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { cardTerminals, commissionRates, dailyReportEvents, dailyReports, locations, moneyMovements, moneyPlaces, shiftLines, shifts } from '@/db/schema';
import { createWorker } from '@/domain/identity';
import { closePeriod, decideClosedEdit } from '@/domain/money';
import { upsertTerminal } from '@/domain/money/refs/banking';
import { withTx } from '@/domain/platform';
import { makeWorld, MONEY_WORLD_LEGAL_ENTITY_IDS, resetDb, type World } from '@/testkit';
import { checkDailyReport, countShiftClose, getDailyReport, getShiftForm, listReportEvents, markShiftNotWorked, openShift, requestReportEdit, revenueSql, reviseDayTotal, reviseReport, submitDayTotal, submitShift } from './index';
import type { ShiftLineInput } from './types';

// Итог дня Маркета (R17, часть A2B решения 5–8): та же смена с `entry_mode = 'day_total'`, деньги теми же функциями.
let w: World;
let term: string;
const DEC4 = new Date('2026-12-04T07:00:00Z');
const DAY = '2026-12-04';
const db = () => getDb();

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(DEC4);
  const made = await upsertTerminal(w.ctx.admin, { idempotencyKey: randomUUID(), locationId: w.loc.market, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 });
  if (!made.ok) throw new Error('terminal');
  term = made.data.id;
  await db().insert(commissionRates).values({ terminalId: term, pct: 1.5, effectiveFrom: '2026-01-01', createdAt: DEC4 });
});

type Res = { ok: true; data: unknown; replayed?: boolean } | { ok: false; error: { code: string; messageKey: string; fields?: Record<string, string> } };
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey} ${JSON.stringify((r.error as { fields?: unknown }).fields ?? null)}`);
  return r.data;
};
const errorOf = (r: Res) => (r.ok ? null : r.error);
const total = (over: Partial<Parameters<typeof submitDayTotal>[1]> = {}, ctx = w.ctx.market) =>
  submitDayTotal(ctx, { idempotencyKey: randomUUID(), locationId: w.loc.market, businessDate: DAY, cash: 30_000_00, card: 100_000_00, ...over });
/** Деньги смены по месту и виду: «касса точки» и «в пути терминала». */
const moneyOf = async (shiftId: string) => (await db().select({ kind: moneyPlaces.kind, flow: moneyMovements.flow, sum: sql<string>`sum(${moneyMovements.amountDelta})` })
  .from(moneyMovements).innerJoin(moneyPlaces, eq(moneyPlaces.id, moneyMovements.placeId)).where(eq(moneyMovements.sourceId, shiftId))
  .groupBy(moneyPlaces.kind, moneyMovements.flow)).map((r) => ({ kind: r.kind, flow: r.flow, sum: Number(r.sum) }));
const revenueOf = async (date = DAY) => (await db().execute(sql`select * from ${revenueSql('rev')} where rev.location_id = ${w.loc.market} and rev.business_date = ${date}`)).rows[0] as
  { cash: string; card: string; revenue: string } | undefined;

describe('итог дня Маркета: сдача двумя суммами', () => {
  it('управляющий сдаёт итог: строки revenue_cash и revenue_card, наличные в кассу, карта «в пути» с комиссией, отчёт сдан, выручка в revenueSql', async () => {
    const done = must(await total());
    expect(done.reportStatus).toBe('submitted');
    const lines = await db().select({ kind: shiftLines.kind, amount: shiftLines.amount, terminalId: shiftLines.terminalId, cashRegisterId: shiftLines.cashRegisterId })
      .from(shiftLines).where(eq(shiftLines.shiftId, done.shiftId));
    expect(lines.sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: 'revenue_card', amount: 100_000_00, terminalId: term, cashRegisterId: null },
      { kind: 'revenue_cash', amount: 30_000_00, terminalId: null, cashRegisterId: null },
    ]);
    const [shift] = await db().select().from(shifts).where(eq(shifts.id, done.shiftId));
    expect(shift).toMatchObject({ entryMode: 'day_total', status: 'submitted', kind: 'single', openedCount: null, closingCount: null, expectedClosing: null, diff: null });
    expect(await moneyOf(done.shiftId)).toEqual(expect.arrayContaining([
      { kind: 'point_till', flow: 'revenue_cash', sum: 30_000_00 },
      { kind: 'transit_terminal', flow: 'revenue_card', sum: 100_000_00 },
      { kind: 'transit_terminal', flow: 'commission', sum: -1_500_00 },
    ]));
    expect(await revenueOf()).toMatchObject({ cash: '3000000', card: '10000000', revenue: '13000000' });
  });

  it('учредитель сдаёт за Маркет — да; управляющий чужой точки — FORBIDDEN', async () => {
    expect(errorOf(await total({}, w.ctx.rest1))?.code).toBe('FORBIDDEN');
    expect((await total({}, w.ctx.admin)).ok).toBe(true);
  });

  it('повтор ключа: тот же автор — тот же итог с replayed, чужой автор — CONFLICT ledger.idempotencyKeyTaken', async () => {
    const key = randomUUID();
    const first = must(await total({ idempotencyKey: key }));
    const again = await total({ idempotencyKey: key });
    expect(again).toMatchObject({ ok: true, replayed: true, data: { shiftId: first.shiftId, reportId: first.reportId } });
    expect(errorOf(await total({ idempotencyKey: key }, w.ctx.admin))).toMatchObject({ code: 'CONFLICT', messageKey: 'ledger.idempotencyKeyTaken' });
    expect(await db().select().from(shiftLines).where(eq(shiftLines.shiftId, first.shiftId))).toHaveLength(2);
  });

  it('закрытый день — money.err.periodClosed; будущая дата — отказ; карта без терминала — ошибка в поле, наличные без терминала — да', async () => {
    await withTx((tx) => closePeriod(tx, w.ctx.admin, { kind: 'day', scopeKey: w.loc.market, periodKey: DAY }));
    expect(errorOf(await total())).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.periodClosed' });
    expect(errorOf(await total({ businessDate: '2026-12-05' }))).toMatchObject({ code: 'VALIDATION', fields: { businessDate: 'cash.err.futureDate' } });
    await db().update(cardTerminals).set({ isActive: false }).where(eq(cardTerminals.id, term));
    expect(errorOf(await total({ businessDate: '2026-12-03' }))).toMatchObject({ code: 'VALIDATION', fields: { card: 'cash.dayTotal.err.noTerminal' } });
    expect(must(await total({ businessDate: '2026-12-03', card: 0 })).reportStatus).toBe('submitted');
  });

  it('режим по флагу ККТ: ресторан и Маркет с ККТ — CONFLICT fullMode; полная смена у Маркета без ККТ — CONFLICT dayTotalMode', async () => {
    expect(errorOf(await total({ locationId: w.loc.rest1 }, w.ctx.admin))).toMatchObject({ code: 'CONFLICT', messageKey: 'cash.dayTotal.err.fullMode' });
    const openMarket = () => openShift(w.ctx.market, { idempotencyKey: randomUUID(), locationId: w.loc.market, kind: 'single', openedCount: 0 });
    expect(errorOf(await openMarket())).toMatchObject({ code: 'CONFLICT', messageKey: 'cash.dayTotal.err.dayTotalMode' });
    await db().update(locations).set({ hasCashRegister: true }).where(eq(locations.id, w.loc.market));
    expect(errorOf(await total())).toMatchObject({ code: 'CONFLICT', messageKey: 'cash.dayTotal.err.fullMode' });
    expect((await openMarket()).ok).toBe(true);
  });
});

describe('итог дня Маркета: правка, «Не работали», чтение', () => {
  it('«Исправить итог»: ревизия +1, деньги обратными и новыми движениями, событие revised со старыми суммами; другие строки — VALIDATION onlyTotals', async () => {
    const done = must(await total());
    const revise = (lines: Parameters<typeof reviseReport>[1]['lines']) => reviseReport(w.ctx.market, { idempotencyKey: randomUUID(), shiftId: done.shiftId, reason: 'Опечатка в сумме', lines });
    expect(errorOf(await revise([{ kind: 'revenue_cash', amount: 1 }, { kind: 'discount', amount: 100, reason: 'скидка' }])))
      .toMatchObject({ code: 'VALIDATION', fields: { lines: 'cash.dayTotal.err.onlyTotals' } });
    const fixed = must(await revise([{ kind: 'revenue_cash', amount: 35_000_00 }, { kind: 'revenue_card', terminalId: term, amount: 90_000_00 }]));
    expect(fixed).toMatchObject({ revision: 2, expected: 0, diff: 0 });
    expect(await revenueOf()).toMatchObject({ cash: '3500000', card: '9000000', revenue: '12500000' });
    const till = (await moneyOf(done.shiftId)).find((m) => m.kind === 'point_till' && m.flow === 'revenue_cash');
    expect(till?.sum).toBe(35_000_00);
    const [shift] = await db().select().from(shifts).where(eq(shifts.id, done.shiftId));
    expect(shift).toMatchObject({ currentRevision: 2, expectedClosing: null, diff: null });
    const [event] = await db().select().from(dailyReportEvents).where(and(eq(dailyReportEvents.shiftId, done.shiftId), eq(dailyReportEvents.kind, 'revised')));
    expect((event.data as { before: { lines: unknown[] } }).before.lines).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'revenue_cash', amount: 30_000_00 })]));
  });

  it('«Не работали» у Маркета «день + ночь» без ККТ: одна смена, режим точки в смене, отчёт сдан; форма и карточка знают режим и суммы итога', async () => {
    await db().update(locations).set({ shiftMode: 'day_night' }).where(eq(locations.id, w.loc.market));
    const skipped = must(await markShiftNotWorked(w.ctx.market, { idempotencyKey: randomUUID(), locationId: w.loc.market, kind: 'single', businessDate: '2026-12-03', reason: 'day_off' }));
    expect(skipped.reportStatus).toBe('submitted');
    const [row] = await db().select({ entryMode: shifts.entryMode }).from(shifts).where(eq(shifts.id, skipped.shiftId));
    expect(row.entryMode).toBe('day_total');
    const done = must(await total());
    expect(done.reportStatus).toBe('submitted');
    const form = must(await getShiftForm(w.ctx.market, { locationId: w.loc.market, businessDate: DAY }));
    expect(form).toMatchObject({ entryMode: 'day_total', requiredKinds: ['single'] });
    expect(form.shifts[0]).toMatchObject({ entryMode: 'day_total', dayTotal: { cash: 30_000_00, card: 100_000_00 } });
    const card = must(await getDailyReport(w.ctx.chief, { id: done.reportId }));
    expect(card).toMatchObject({ preliminary: false, totals: { revenue: 130_000_00 } });
    expect(card.shifts[0]).toMatchObject({ entryMode: 'day_total', dayTotal: { cash: 30_000_00, card: 100_000_00 } });
  });
});

/** Полная смена Маркета, открытая до выкатки: точка была с ККТ, потом флаг сняли — точка стала `day_total`, смена осталась `full`. */
async function legacyOpenShift() {
  const PIN = '4321';
  const worker = must(await createWorker(w.ctx.admin, { idempotencyKey: randomUUID(), fullName: 'Кассир Маркета', locationId: w.loc.market, pin: PIN }));
  await db().update(locations).set({ hasCashRegister: true }).where(eq(locations.id, w.loc.market));
  const opened = must(await openShift(w.ctx.market, { idempotencyKey: randomUUID(), locationId: w.loc.market, kind: 'single', openedCount: 0 }));
  await db().update(locations).set({ hasCashRegister: false }).where(eq(locations.id, w.loc.market));
  return { shiftId: opened.shiftId, signer: { workerId: worker.workerId, pin: PIN } };
}
const FULL_LINES: ShiftLineInput[] = [{ kind: 'revenue_cash', amount: 50_000_00 }, { kind: 'revenue_card', terminalId: '', amount: 20_000_00 }, { kind: 'discount', amount: 1_000_00, reason: 'скидка постоянному' }];
const fullLines = (): ShiftLineInput[] => FULL_LINES.map((l) => (l.kind === 'revenue_card' ? { ...l, terminalId: term } : l));
const linesOf = async (shiftId: string) => (await db().select({ kind: shiftLines.kind, amount: shiftLines.amount, revision: shiftLines.revision }).from(shiftLines)
  .where(eq(shiftLines.shiftId, shiftId))).sort((a, b) => a.kind.localeCompare(b.kind));

describe('итог дня Маркета: режим смены, а не точки', () => {
  it('полная смена, открытая до выкатки, сдаётся полным путём: форма дня — полная, итог того же дня — CONFLICT shiftExists', async () => {
    const { shiftId, signer } = await legacyOpenShift();
    expect(must(await getShiftForm(w.ctx.market, { locationId: w.loc.market, businessDate: DAY })).entryMode).toBe('full');
    must(await countShiftClose(w.ctx.market, { shiftId, closingCount: 50_000_00, lines: fullLines(), signer }));
    expect(must(await submitShift(w.ctx.market, { shiftId, submitKey: randomUUID(), lines: fullLines() })).reportStatus).toBe('submitted');
    expect(errorOf(await total())).toMatchObject({ code: 'CONFLICT', messageKey: 'cash.err.shiftExists' });
    const form = must(await getShiftForm(w.ctx.market, { locationId: w.loc.market, businessDate: DAY }));
    expect(form).toMatchObject({ entryMode: 'full' });
    expect(form.shifts[0]).toMatchObject({ entryMode: 'full', dayTotal: null, status: 'submitted' });
  });

  it('правка итога на полной смене — CONFLICT notDayTotal, её строки и ревизия целы', async () => {
    const { shiftId, signer } = await legacyOpenShift();
    must(await countShiftClose(w.ctx.market, { shiftId, closingCount: 50_000_00, lines: fullLines(), signer }));
    must(await submitShift(w.ctx.market, { shiftId, submitKey: randomUUID(), lines: fullLines() }));
    const before = await linesOf(shiftId);
    expect(before).toHaveLength(3);
    expect(errorOf(await reviseDayTotal(w.ctx.market, { idempotencyKey: randomUUID(), shiftId, reason: 'Опечатка в сумме', cash: 1_00, card: 0 })))
      .toMatchObject({ code: 'CONFLICT', messageKey: 'cash.dayTotal.err.notDayTotal' });
    expect(await linesOf(shiftId)).toEqual(before);
    const [shift] = await db().select({ currentRevision: shifts.currentRevision }).from(shifts).where(eq(shifts.id, shiftId));
    expect(shift.currentRevision).toBe(1);
  });

  it('«Исправить итог» двумя суммами: ревизия +1; карта > 0 без терминала — ошибка в поле card, ничего не пишется', async () => {
    const done = must(await total());
    const fix = (cash: number, card: number) => reviseDayTotal(w.ctx.market, { idempotencyKey: randomUUID(), shiftId: done.shiftId, reason: 'Опечатка в сумме', cash, card });
    expect(must(await fix(35_000_00, 90_000_00))).toMatchObject({ revision: 2, expected: 0, diff: 0 });
    expect(await revenueOf()).toMatchObject({ cash: '3500000', card: '9000000', revenue: '12500000' });
    // история карточки: прежние наличные и карта итога
    const history = must(await listReportEvents(w.ctx.market, { reportId: done.reportId }));
    expect(history.find((e) => e.kind === 'revised')?.before).toMatchObject({ dayTotal: { cash: 30_000_00, card: 100_000_00 } });
    await db().update(cardTerminals).set({ isActive: false }).where(eq(cardTerminals.id, term));
    expect(errorOf(await fix(35_000_00, 5_000_00))).toMatchObject({ code: 'VALIDATION', fields: { card: 'cash.dayTotal.err.noTerminal' } });
    const [shift] = await db().select({ currentRevision: shifts.currentRevision }).from(shifts).where(eq(shifts.id, done.shiftId));
    expect(shift.currentRevision).toBe(2);
    expect(await db().select().from(dailyReportEvents).where(eq(dailyReportEvents.shiftId, done.shiftId))).toHaveLength(1);
  });
});

describe('итог дня Маркета: отказы сдачи (решение 7)', () => {
  it('двойное нажатие того же автора — оба ответа ok, один replayed, смена одна', async () => {
    const key = randomUUID();
    const both = await Promise.all([total({ idempotencyKey: key }), total({ idempotencyKey: key })]);
    expect(both.map((r) => (r.ok ? 'ok' : `${r.error.code} ${r.error.messageKey}`))).toEqual(['ok', 'ok']);
    expect(both.filter((r) => r.ok && r.replayed)).toHaveLength(1);
    const [report] = await db().select({ id: dailyReports.id }).from(dailyReports).where(and(eq(dailyReports.locationId, w.loc.market), eq(dailyReports.businessDate, DAY)));
    expect(await db().select().from(shifts).where(eq(shifts.reportId, report.id))).toHaveLength(1);
  });

  it('вторая сдача того же дня новым ключом — CONFLICT shiftExists; проверенный и закрытый отчёт — CONFLICT reportLocked', async () => {
    const done = must(await total());
    expect(errorOf(await total())).toMatchObject({ code: 'CONFLICT', messageKey: 'cash.err.shiftExists' });
    must(await checkDailyReport(w.ctx.chief, { reportId: done.reportId }));
    expect(errorOf(await total())).toMatchObject({ code: 'CONFLICT', messageKey: 'cash.err.reportLocked' });
    const prev = must(await total({ businessDate: '2026-12-03' }));
    await db().update(dailyReports).set({ status: 'closed' }).where(eq(dailyReports.id, prev.reportId));
    expect(errorOf(await total({ businessDate: '2026-12-03' }))).toMatchObject({ code: 'CONFLICT', messageKey: 'cash.err.reportLocked' });
  });

  it('несколько терминалов: одна сумма карты — ошибка byTerminal в поле card; карта по терминалам — строка на каждый', async () => {
    const second = must(await upsertTerminal(w.ctx.admin, { idempotencyKey: randomUUID(), locationId: w.loc.market, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, reconCode: 'MARKET-2' }));
    expect(errorOf(await total())).toMatchObject({ code: 'VALIDATION', fields: { card: 'cash.dayTotal.err.byTerminal' } });
    const done = must(await total({ card: null, cardByTerminal: [{ terminalId: term, amount: 600_00 }, { terminalId: second.id, amount: 400_00 }] }));
    const cards = await db().select({ terminalId: shiftLines.terminalId, amount: shiftLines.amount }).from(shiftLines)
      .where(and(eq(shiftLines.shiftId, done.shiftId), eq(shiftLines.kind, 'revenue_card')));
    expect(cards.sort((a, b) => b.amount - a.amount)).toEqual([{ terminalId: term, amount: 600_00 }, { terminalId: second.id, amount: 400_00 }]);
  });
});

describe('итог дня Маркета: чужой ключ под блокировкой отчёта (таск 24)', () => {
  /** Ждёт, пока в базе теста кто-то стоит на блокировке строки: сдача дошла до вставки отчёта дня. */
  async function waitForLockWait() {
    for (let i = 0; i < 250; i += 1) {
      const { rows } = await db().execute(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
      if ((rows[0] as { n: number }).n > 0) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('сдача не дошла до блокировки');
  }

  it('ключ занят чужим автором между ранней проверкой и блокировкой — CONFLICT, пустой отчёт дня откатывается', async () => {
    const key = randomUUID();
    const OTHER_DAY = '2026-12-03';
    const ROLLBACK = new Error('откат держателя');
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let inserted!: () => void;
    const holding = new Promise<void>((r) => { inserted = r; });
    // держатель вставил отчёт того же дня и не фиксирует: сдача учредителя пройдёт раннюю проверку ключа и встанет на своей вставке
    const holder = withTx(async (tx) => {
      await tx.insert(dailyReports).values({ locationId: w.loc.market, businessDate: OTHER_DAY, createdAt: DEC4 });
      inserted();
      await gate;
      throw ROLLBACK;
    }).catch((e: unknown) => { if (e !== ROLLBACK) throw e; });
    await holding;
    const late = total({ idempotencyKey: key, businessDate: OTHER_DAY }, w.ctx.admin);
    await waitForLockWait();
    must(await total({ idempotencyKey: key }));
    release();
    await holder;
    expect(errorOf(await late)).toMatchObject({ code: 'CONFLICT', messageKey: 'ledger.idempotencyKeyTaken' });
    expect(await db().select().from(dailyReports).where(and(eq(dailyReports.locationId, w.loc.market), eq(dailyReports.businessDate, OTHER_DAY)))).toEqual([]);
  });
});

describe('«Исправить итог»: чужая точка и закрытый день (таск 24)', () => {
  const fix = (shiftId: string, ctx = w.ctx.market, extra: { closedEditId?: string } = {}) =>
    reviseDayTotal(ctx, { idempotencyKey: randomUUID(), shiftId, reason: 'Опечатка в сумме', cash: 35_000_00, card: 90_000_00, ...extra });
  const revisionOf = async (shiftId: string) => (await db().select({ r: shifts.currentRevision }).from(shifts).where(eq(shifts.id, shiftId)))[0].r;

  it('управляющий чужой точки по id смены Маркета — FORBIDDEN, итог не тронут', async () => {
    const done = must(await total());
    expect(errorOf(await fix(done.shiftId, w.ctx.rest1))?.code).toBe('FORBIDDEN');
    expect(await revisionOf(done.shiftId)).toBe(1);
    expect(await revenueOf()).toMatchObject({ cash: '3000000', card: '10000000' });
  });

  it('закрытый день без closedEditId — money.err.periodClosed; закрытый отчёт без разрешения — closedNeedsPermit, с разрешением учредителя — ревизия 2', async () => {
    const done = must(await total());
    await withTx((tx) => closePeriod(tx, w.ctx.admin, { kind: 'day', scopeKey: w.loc.market, periodKey: DAY }));
    expect(errorOf(await fix(done.shiftId))).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.periodClosed' });
    // так отчёт закрывает неделя банка: статус «закрыт» и закрытый день
    await db().update(dailyReports).set({ status: 'closed' }).where(eq(dailyReports.id, done.reportId));
    expect(errorOf(await fix(done.shiftId))).toMatchObject({ code: 'CONFLICT', messageKey: 'cashctl.err.closedNeedsPermit' });
    const asked = must(await requestReportEdit(w.ctx.market, { idempotencyKey: randomUUID(), reportId: done.reportId, reason: 'нужна правка итога' }));
    must(await decideClosedEdit(w.ctx.admin, { requestId: asked.requestId, decision: 'approved' }));
    expect(must(await fix(done.shiftId, w.ctx.market, { closedEditId: asked.requestId }))).toMatchObject({ revision: 2 });
    expect(await revenueOf()).toMatchObject({ cash: '3500000', card: '9000000' });
  });
});
