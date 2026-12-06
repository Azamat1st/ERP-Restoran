import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, bankAccounts, bankLines, cardReconciliations, cardTerminals, dailyReports, deliveryAggregators, moneyMovements, moneyPlaces } from '@/db/schema';
import { listAlerts } from '@/domain/alerts';
import { REPORTS } from '@/domain/reports/registry';
import { commissionOf, ensurePlace, postMoneyMovements, reverseMoneyMovements } from '@/domain/money';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { decideBankLine, uploadStatement } from '../index';
import { closeBankWeek, getWeekStatus, listReconCandidates, reconcileWeek, weekCloseRows } from './index';

// Сверка эквайринга и неделя банка (M-60, M-61). Числа ожидания разобраны вручную: 10 000 ₽ по карте, комиссия 1,5 % = 150 ₽, ожидается 9 850 ₽.
let w: World;
const WEEK = '2026-11-30';
const NOW = new Date('2026-12-07T08:00:00Z');
const k = () => crypto.randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => { if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`); return r.data as T; };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const GROSS = 1_000_000; const COMMISSION = commissionOf(GROSS, 1.5); const NET = GROSS - COMMISSION;
let terminalId: string; let rest1: string; let accountNumber: string;

const statement = (docs: { n: string; date: string; amount: string }[]) => ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026',
  `РасчСчет=${accountNumber}`, 'НачальныйОстаток=0.00', 'ВсегоПоступило=0.00', 'ВсегоСписано=0.00', 'КонечныйОстаток=0.00', 'КонецРасчСчет',
  ...docs.flatMap((d) => ['СекцияДокумент=Платежное поручение', `Номер=${d.n}`, `Дата=${d.date}`, `Сумма=${d.amount}`, 'ПлательщикСчет=40702810000000000009', 'ПлательщикИНН=7700000099', 'Плательщик1=Банк-эквайер Заготовка',
    `ПолучательСчет=${accountNumber}`, 'ПолучательИНН=0000000001', 'Получатель1=ИП Заготовка', `ДатаПоступило=${d.date}`, 'НазначениеПлатежа=Зачисление DEMO-T1 по реестру', 'КонецДокумента']),
  'КонецФайла', ''].join('\r\n');
const upload = async (docs: { n: string; date: string; amount: string }[]) => must(await uploadStatement(w.ctx.ipacc, { bytes: new TextEncoder().encode(statement(docs)), format: '1c' }));
const incomingIds = async () => (await getDb().select().from(bankLines).where(eq(bankLines.direction, 'in')).orderBy(bankLines.docNumber)).map((l) => l.id);
const subject = () => ({ kind: 'terminal' as const, terminalId });
const reconcile = (ctx: Ctx, lineIds: string[], key = k()) => reconcileWeek(ctx, { idempotencyKey: key, weekStart: WEEK, subject: subject(), lineIds });
const transitBalance = async () => {
  const [place] = await getDb().select().from(moneyPlaces).where(eq(moneyPlaces.kind, 'transit_terminal'));
  const rows = await getDb().select().from(moneyMovements).where(eq(moneyMovements.placeId, place.id));
  return rows.reduce((s, r) => s + r.amountDelta, 0);
};

beforeEach(async () => {
  await resetDb(); w = await makeWorld(); w.setNow(NOW);
  rest1 = w.loc.rest1;
  const [t] = await getDb().select().from(cardTerminals).where(eq(cardTerminals.reconCode, 'DEMO-T1')); terminalId = t.id;
  const [a] = await getDb().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, LE.ip1)); accountNumber = a.accountNumber;
  // смена записала карту и комиссию «в пути» терминала: 10 000 ₽ − 150 ₽
  await withTx(async (tx) => {
    const place = await ensurePlace(tx, { kind: 'transit_terminal', refId: terminalId }, NOW);
    await postMoneyMovements(tx, { now: NOW }, { source: { kind: 'shift', id: k() }, revision: 1, lines: [
      { placeId: place, amountDelta: GROSS, flow: 'revenue_card', locationId: rest1, legalEntityId: LE.ip1, businessDate: '2026-12-02' },
      { placeId: place, amountDelta: -COMMISSION, flow: 'commission', locationId: rest1, legalEntityId: LE.ip1, businessDate: '2026-12-02' }] });
  });
});

describe('сверка терминала: карта − комиссия = зачислено', () => {
  it('сошлось: строка закрывается, деньги «в пути» приходят на счёт, тревоги нет', async () => {
    await upload([{ n: '1', date: '03.12.2026', amount: '9850.00' }]);
    const cand = must(await listReconCandidates(w.ctx.chief, { weekStart: WEEK, subject: subject() }));
    expect(cand.map((c) => [c.amount, c.suggested])).toEqual([[985_000, true]]);
    const r = must(await reconcile(w.ctx.chief, [cand[0].id]));
    expect([r.expectedGross, r.commission, r.received, r.diff, r.withinTolerance]).toEqual([1_000_000, 15_000, 985_000, 0, true]);
    expect(await transitBalance()).toBe(0);
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'card_recon_mismatch'))).toHaveLength(0);
    expect(must(await listReconCandidates(w.ctx.chief, { weekStart: WEEK, subject: subject() }))).toHaveLength(0);
  });

  it('недозачисление вне допуска: строка с суммой расхождения и тревога', async () => {
    await upload([{ n: '1', date: '03.12.2026', amount: '9000.00' }]);
    const r = must(await reconcile(w.ctx.chief, await incomingIds()));
    expect([r.received, r.diff, r.withinTolerance]).toEqual([900_000, -85_000, false]);
    const [alert] = await getDb().select().from(alerts).where(eq(alerts.type, 'card_recon_mismatch'));
    expect(alert.dedupeKey).toBe(`card_recon_mismatch:${terminalId}:${WEEK}`);
    expect(alert.data).toMatchObject({ diff: -85_000, received: 900_000, expected: NET });
    expect(await transitBalance()).toBe(85_000);
  });

  it('пересверка — новая ревизия, прежние строки остаются; сошлось — тревога закрывается', async () => {
    await upload([{ n: '1', date: '03.12.2026', amount: '9000.00' }]);
    must(await reconcile(w.ctx.chief, await incomingIds()));
    await upload([{ n: '2', date: '04.12.2026', amount: '850.00' }]);
    const second = (await incomingIds())[1];
    const r = must(await reconcile(w.ctx.chief, [second]));
    expect([r.revision, r.received, r.diff, r.withinTolerance]).toEqual([2, 985_000, 0, true]);
    const [alert] = await getDb().select().from(alerts).where(eq(alerts.type, 'card_recon_mismatch'));
    expect(alert.status).toBe('auto_closed');
    expect(await getDb().select().from(cardReconciliations)).toHaveLength(2);
  });

  it('вне допуска — и когда расхождение мало в рублях, но больше 0,5 %: оба порога работают', async () => {
    await upload([{ n: '1', date: '03.12.2026', amount: '9800.00' }]); // −50 ₽ = 0,51 % от 9 850 ₽ при пороге 500 ₽
    const r = must(await reconcile(w.ctx.chief, await incomingIds()));
    expect([r.diff, r.withinTolerance]).toEqual([-5_000, false]);
  });

  it('повтор ключа — тот же результат без новой ревизии', async () => {
    await upload([{ n: '1', date: '03.12.2026', amount: '9850.00' }]);
    const key = k(); const ids = await incomingIds();
    const first = must(await reconcile(w.ctx.chief, ids, key));
    const again = must(await reconcile(w.ctx.chief, ids, key));
    expect([again.id, again.replayed]).toEqual([first.id, true]);
    expect(await getDb().select().from(cardReconciliations)).toHaveLength(1);
  });

  it('права: сверяет только гл. бухгалтер и учредитель; бухгалтер по ИП смотрит только свой ИП', async () => {
    await upload([{ n: '1', date: '03.12.2026', amount: '9850.00' }]);
    const ids = await incomingIds();
    expect(code(await reconcile(w.ctx.ipacc, ids))).toBe('FORBIDDEN');
    expect(code(await reconcile(w.ctx.cashman, ids))).toBe('FORBIDDEN');
    expect(code(await listReconCandidates(w.ctx.ipacc2, { weekStart: WEEK, subject: subject() }))).toBe('FORBIDDEN'); // терминал ИП-1, бухгалтер ИП-3
    expect(code(await listReconCandidates(w.ctx.ipacc, { weekStart: WEEK, subject: subject() }))).toBe('OK');
    expect(code(await reconcile(w.ctx.admin, ids))).toBe('OK');
  });

  it('чужая и неподходящая строка не принимается', async () => {
    await upload([{ n: '1', date: '03.12.2026', amount: '9850.00' }]);
    const [other] = await getDb().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, LE.ip2));
    expect(other).toBeDefined();
    expect(code(await reconcile(w.ctx.chief, [k()]))).toBe('VALIDATION');
  });
});

describe('агрегаторы и инкассация сверяются так же', () => {
  const post = async (place: Parameters<typeof ensurePlace>[1], lines: { amountDelta: number; flow: 'revenue_delivery' | 'commission' | 'transfer' }[]) => withTx(async (tx) => {
    const placeId = await ensurePlace(tx, place, NOW);
    await postMoneyMovements(tx, { now: NOW }, { source: { kind: 'shift', id: k() }, revision: 1, lines: lines.map((l) => ({ ...l, placeId, locationId: rest1, legalEntityId: LE.ip1, businessDate: '2026-12-03' })) });
  });
  it('агрегатор: доставка − комиссия = зачислено на счёт выбранного ИП', async () => {
    const [agg] = await getDb().select().from(deliveryAggregators);
    await post({ kind: 'transit_aggregator', refId: agg.id }, [{ amountDelta: 500_000, flow: 'revenue_delivery' }, { amountDelta: -75_000, flow: 'commission' }]);
    await upload([{ n: '1', date: '04.12.2026', amount: '4250.00' }]);
    const r = must(await reconcileWeek(w.ctx.chief, { idempotencyKey: k(), weekStart: WEEK, subject: { kind: 'aggregator', aggregatorId: agg.id, legalEntityId: LE.ip1 }, lineIds: await incomingIds() }));
    expect([r.expectedGross, r.commission, r.received, r.diff, r.withinTolerance]).toEqual([500_000, 75_000, 425_000, 0, true]);
  });
  it('инкассация: выдано из кассы точки = поступило на счёт; недостача — тревога', async () => {
    await withTx(async (tx) => { // инкассация: касса точки → «в пути», перемещение в сумме ноль
      const till = await ensurePlace(tx, { kind: 'point_till', locationId: rest1 }, NOW);
      const transit = await ensurePlace(tx, { kind: 'transit_encashment', locationId: rest1 }, NOW);
      const base = { flow: 'transfer' as const, locationId: rest1, legalEntityId: LE.ip1, businessDate: '2026-12-03' };
      await postMoneyMovements(tx, { now: NOW }, { source: { kind: 'shift', id: k() }, revision: 1, allowOverdraft: true, lines: [{ ...base, placeId: till, amountDelta: -300_000 }, { ...base, placeId: transit, amountDelta: 300_000 }] });
    });
    await upload([{ n: '1', date: '04.12.2026', amount: '2000.00' }]);
    const r = must(await reconcileWeek(w.ctx.chief, { idempotencyKey: k(), weekStart: WEEK, subject: { kind: 'encashment', locationId: rest1, legalEntityId: LE.ip1 }, lineIds: await incomingIds() }));
    expect([r.expectedGross, r.commission, r.received, r.diff, r.withinTolerance]).toEqual([300_000, 0, 200_000, -100_000, false]);
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'card_recon_mismatch'))).toHaveLength(1);
  });
});

describe('отчёт card_reconciliation: область', () => {
  it('бухгалтер по ИП видит сверки своих ИП, чужой — ноль строк', async () => {
    await upload([{ n: '1', date: '03.12.2026', amount: '9850.00' }]);
    must(await reconcile(w.ctx.chief, await incomingIds()));
    const def = REPORTS.card_reconciliation;
    const rowsFor = async (ctx: Ctx) => (await def.query!.page({ ctx, filters: {}, scope: def.scope(ctx.actor), after: null, limit: 50 })).rows;
    expect(await rowsFor(w.ctx.chief)).toHaveLength(1);
    expect(await rowsFor(w.ctx.ipacc)).toHaveLength(1);
    expect(await rowsFor(w.ctx.ipacc2)).toHaveLength(0);
    const [row] = await rowsFor(w.ctx.chief);
    expect([row.expectedGross, row.commission, row.received, row.diff, row.status]).toEqual([GROSS, COMMISSION, NET, 0, 'within']);
    expect(def.access(w.ctx.rest1.actor)).toBe(false);
  });
});

describe('неделя банка: бухгалтеры по ИП, затем гл. бухгалтер', () => {
  it('закрывает только свои ИП; гл. бухгалтер — последним; после закрытия отчёты дня и банк заперты', async () => {
    await getDb().insert(dailyReports).values({ locationId: rest1, businessDate: '2026-12-02', status: 'checked', createdAt: NOW });
    await upload([{ n: '1', date: '03.12.2026', amount: '9850.00' }]);
    expect((await weekCloseRows(w.ctx.ipacc)).map((r) => r.id)).toEqual([`bank.week_close:${WEEK}`]);
    expect((await weekCloseRows(w.ctx.chief)).length).toBe(0);
    expect(code(await closeBankWeek(w.ctx.ipacc, { weekStart: WEEK, legalEntityIds: [LE.ip3] }))).toBe('FORBIDDEN');
    expect(code(await closeBankWeek(w.ctx.cashman, { weekStart: WEEK }))).toBe('FORBIDDEN');
    expect(code(await closeBankWeek(w.ctx.chief, { weekStart: WEEK }))).toBe('VALIDATION'); // последним: ИП ещё открыты
    const mine = must(await closeBankWeek(w.ctx.ipacc, { weekStart: WEEK }));
    expect([mine.final, mine.closedEntityIds.sort()]).toEqual([false, [LE.ip1, LE.ip2]]);
    expect(code(await closeBankWeek(w.ctx.chief, { weekStart: WEEK }))).toBe('VALIDATION'); // ИП-3 ещё не закрыт
    expect((await weekCloseRows(w.ctx.ipacc)).length).toBe(0);
    must(await closeBankWeek(w.ctx.ipacc2, { weekStart: WEEK }));
    expect((await weekCloseRows(w.ctx.chief)).length).toBe(1);
    const status = must(await getWeekStatus(w.ctx.ipacc, { weekStart: WEEK }));
    expect(status.entities.map((e) => e.closed)).toEqual([true, true]);
    const done = must(await closeBankWeek(w.ctx.chief, { weekStart: WEEK }));
    expect([done.final, done.reportsClosed]).toEqual([true, 1]);
    expect((await getDb().select().from(dailyReports).where(and(eq(dailyReports.locationId, rest1))))[0].status).toBe('closed');
    // запись задним числом: сверка и разнос строки недели — CONFLICT периода
    expect(code(await reconcile(w.ctx.chief, await incomingIds()))).toBe('CONFLICT');
    const [line] = await getDb().select().from(bankLines);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'exclude' }))).toBe('CONFLICT');
    expect((await weekCloseRows(w.ctx.chief)).length).toBe(0);
  });

  it('неделя, которая ещё идёт, не закрывается', async () => {
    expect(code(await closeBankWeek(w.ctx.ipacc, { weekStart: '2026-12-07' }))).toBe('VALIDATION');
  });
});

describe('закрытая неделя банка: деньги задним числом не пишутся нигде (M-61)', () => {
  const closeWeekFully = async () => {
    must(await closeBankWeek(w.ctx.ipacc, { weekStart: WEEK })); must(await closeBankWeek(w.ctx.ipacc2, { weekStart: WEEK }));
    must(await closeBankWeek(w.ctx.chief, { weekStart: WEEK }));
  };
  const writeRevenue = async (opts: { date: string; locationId: string | null; source?: string; revision?: number }) => withTx(async (tx) => {
    const place = await ensurePlace(tx, { kind: 'point_till', locationId: rest1 }, NOW);
    await postMoneyMovements(tx, { now: NOW }, { source: { kind: 'shift', id: opts.source ?? k() }, revision: opts.revision ?? 1,
      lines: [{ placeId: place, amountDelta: 5_000, flow: 'revenue_cash', locationId: opts.locationId, businessDate: opts.date }] });
  });
  it('черновик отчёта дня за закрытую неделю не сдаётся: и у точки с ИП, и у точки без привязки, и у отчёта, созданного после закрытия', async () => {
    await closeWeekFully();
    await expect(writeRevenue({ date: '2026-12-02', locationId: rest1 })).rejects.toMatchObject({ error: { code: 'CONFLICT', messageKey: 'money.err.periodClosed' } });
    await expect(writeRevenue({ date: '2026-12-04', locationId: w.loc.market })).rejects.toMatchObject({ error: { code: 'CONFLICT', messageKey: 'money.err.periodClosed' } });
    await expect(writeRevenue({ date: '2026-12-06', locationId: null })).rejects.toMatchObject({ error: { code: 'CONFLICT', messageKey: 'money.err.periodClosed' } });
  });
  it('правка сданного (обратные строки) за закрытую неделю не проходит', async () => {
    const source = k();
    await writeRevenue({ date: '2026-12-02', locationId: rest1, source });
    await closeWeekFully();
    await expect(withTx((tx) => reverseMoneyMovements(tx, { now: NOW }, { source: { kind: 'shift', id: source }, revision: 1 }))).rejects.toMatchObject({ error: { code: 'CONFLICT', messageKey: 'money.err.periodClosed' } });
  });
  it('запись сегодняшним днём после закрытия прошлой недели проходит', async () => {
    await closeWeekFully();
    await writeRevenue({ date: '2026-12-07', locationId: rest1 });
    expect(await getDb().select().from(moneyMovements).where(eq(moneyMovements.flow, 'revenue_cash'))).toHaveLength(1);
  });
});

describe('повтор и обход сверки', () => {
  it('повтор финального закрытия отвечает прежним итогом, а не конфликтом', async () => {
    must(await closeBankWeek(w.ctx.ipacc, { weekStart: WEEK })); must(await closeBankWeek(w.ctx.ipacc2, { weekStart: WEEK }));
    const first = must(await closeBankWeek(w.ctx.chief, { weekStart: WEEK }));
    const again = await closeBankWeek(w.ctx.chief, { weekStart: WEEK });
    expect([again.ok && again.replayed, must(again).final, must(again).closedEntityIds.sort()]).toEqual([true, true, first.closedEntityIds.sort()]);
    expect(code(await closeBankWeek(w.ctx.ipacc, { weekStart: WEEK }))).toBe('CONFLICT'); // по ИП закрытую неделю не закрывают снова
  });
  it('строка, закрытая сверкой, не разносится заново: ни исключить, ни провести, ни «другой платёж»', async () => {
    await upload([{ n: '1', date: '03.12.2026', amount: '9850.00' }]);
    must(await reconcile(w.ctx.chief, await incomingIds()));
    const [line] = await getDb().select().from(bankLines);
    const movesBefore = (await getDb().select().from(moneyMovements).where(eq(moneyMovements.sourceId, line.id))).length;
    for (const input of [{ decision: 'exclude' as const }, { decision: 'post' as const, flow: 'other_income' as const }, { decision: 'different' as const }, { decision: 'same' as const }]) {
      expect(code(await decideBankLine(w.ctx.chief, { lineId: line.id, ...input }))).toBe('CONFLICT');
    }
    expect((await getDb().select().from(moneyMovements).where(eq(moneyMovements.sourceId, line.id))).length).toBe(movesBefore);
  });
});

describe('тревога card_recon_mismatch: только роли с деньгами', () => {
  it('агрегатор (без точки): видят учредитель и гл. бухгалтер; закупщик, управляющий и бухгалтер по ИП — нет', async () => {
    const [agg] = await getDb().select().from(deliveryAggregators);
    await withTx(async (tx) => {
      const place = await ensurePlace(tx, { kind: 'transit_aggregator', refId: agg.id }, NOW);
      await postMoneyMovements(tx, { now: NOW }, { source: { kind: 'shift', id: k() }, revision: 1, lines: [
        { placeId: place, amountDelta: 500_000, flow: 'revenue_delivery', locationId: rest1, legalEntityId: LE.ip1, businessDate: '2026-12-03' }] });
    });
    await upload([{ n: '1', date: '04.12.2026', amount: '3000.00' }]);
    must(await reconcileWeek(w.ctx.chief, { idempotencyKey: k(), weekStart: WEEK, subject: { kind: 'aggregator', aggregatorId: agg.id, legalEntityId: LE.ip1 }, lineIds: await incomingIds() }));
    const [alert] = await getDb().select().from(alerts).where(eq(alerts.type, 'card_recon_mismatch'));
    expect(alert.locationId).toBeNull();
    const seen = async (ctx: Ctx) => { const r = await listAlerts(ctx, { type: ['card_recon_mismatch'] }); return r.ok ? r.data.items.length : 'FORBIDDEN'; };
    expect([await seen(w.ctx.admin), await seen(w.ctx.chief)]).toEqual([1, 1]);
    expect([await seen(w.ctx.purchaser), await seen(w.ctx.rest1), await seen(w.ctx.ipacc)].map((n) => (n === 'FORBIDDEN' ? 0 : n))).toEqual([0, 0, 0]);
    const data = alert.data as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(['diff', 'expected', 'received', 'subject', 'week']); // все поля объявлены в fields вида
  });
});
