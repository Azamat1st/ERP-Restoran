import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { employeeAssignments, employeeDebtEntries, viewLog } from '@/db/schema';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import {
  addEmployeeDebt, addEmployeeDebtInternal, employeeDebtBalance, expectedSalary, getEmployee, listEmployeeRequests, listEmployees, listRateArchive,
  recordTimesheet, requestEmployeeChange,
} from './index';

let w: World;
let pw: PayrollWorld;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-04T07:00:00Z'));
  pw = await makePayrollWorld(w);
});
const tx = <T>(fn: Parameters<ReturnType<typeof getDb>['transaction']>[0]) => getDb().transaction(fn) as Promise<T>;
const sys = () => ({ now: new Date('2026-12-04T07:00:00Z') });

describe('долги сотрудников', () => {
  it('внутренняя запись: по карточке и по учётке; повтор причины ничего не добавляет; гашение уменьшает', async () => {
    const shiftId = randomUUID();
    await getDb().update((await import('@/db/schema')).employees).set({ userId: w.ctx.purchaser.actor.userId }).where(eq((await import('@/db/schema')).employees.id, pw.unofficial));
    const first = await tx<{ created: boolean; employeeId: string }>((t) => addEmployeeDebtInternal(t, sys(), { userId: w.ctx.purchaser.actor.userId, kind: 'shortage', amount: 700_00, source: { shiftId } }));
    const again = await tx<{ created: boolean }>((t) => addEmployeeDebtInternal(t, sys(), { employeeId: pw.unofficial, kind: 'shortage', amount: 700_00, source: { shiftId } }));
    expect(first).toMatchObject({ created: true, employeeId: pw.unofficial });
    expect(again.created).toBe(false);
    await tx((t) => addEmployeeDebtInternal(t, sys(), { employeeId: pw.unofficial, kind: 'offset', amount: 200_00, idempotencyKey: randomUUID() }));
    expect(await tx((t) => employeeDebtBalance(t, pw.unofficial))).toBe(500_00);
    expect((await getDb().select().from(employeeDebtEntries)).map((r) => r.amountDelta)).toEqual([700_00, -200_00]);
  });

  it('плохая сумма и неизвестная учётка отклоняются', async () => {
    await expect(tx((t) => addEmployeeDebtInternal(t, sys(), { employeeId: pw.unofficial, kind: 'loan', amount: 0 }))).rejects.toMatchObject({ error: { code: 'VALIDATION' } });
    await expect(tx((t) => addEmployeeDebtInternal(t, sys(), { userId: w.ctx.purchaser2.actor.userId, kind: 'loan', amount: 5 }))).rejects.toMatchObject({ error: { code: 'NOT_FOUND' } });
  });

  it('ручной долг: гл. бухгалтер и учредитель; остальные FORBIDDEN; повтор ключа без дубля', async () => {
    const key = randomUUID();
    const input = { idempotencyKey: key, employeeId: pw.official, kind: 'broken_dishes' as const, amount: 1_500_00, comment: 'разбил тарелки' };
    const a = await addEmployeeDebt(w.ctx.chief, input);
    const b = await addEmployeeDebt(w.ctx.chief, input);
    expect(a.ok && b.ok && b.replayed && b.data.balance === 1_500_00).toBe(true);
    expect(await getDb().select().from(employeeDebtEntries)).toHaveLength(1);
    const taken = await addEmployeeDebt(w.ctx.admin, input);
    expect(!taken.ok && taken.error.messageKey).toBe('ledger.idempotencyKeyTaken');
    for (const ctx of [w.ctx.rest1, w.ctx.purchaser, w.ctx.ipacc, w.ctx.cashman]) {
      const r = await addEmployeeDebt(ctx, { ...input, idempotencyKey: randomUUID() });
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
  });
});

describe('ожидаемая зарплата', () => {
  const expected = (employeeId: string, month = '2026-12') => tx<number | null>((t) => expectedSalary(t, { employeeId, month }));
  const worked = (employeeId: string, date: string, shifts: number, hours: number) =>
    recordTimesheet(w.ctx.chief, { idempotencyKey: randomUUID(), locationId: employeeId === pw.other ? w.loc.rest2 : w.loc.rest1, workDate: date, entries: [{ employeeId, shifts, hours }] });

  it('оклад — ставка месяца; день и смена — по табелю прошлого месяца; истории нет — null', async () => {
    expect(await expected(pw.official)).toBe(60_000_00);
    expect(await expected(pw.unofficial)).toBeNull();
    // сотрудники «работали» и в ноябре: назначение с ноября (табель пишется только своим людям точки)
    await getDb().insert(employeeAssignments).values([{ employeeId: pw.unofficial, locationId: w.loc.rest1 }, { employeeId: pw.other, locationId: w.loc.rest2 }]
      .map((r) => ({ ...r, fromMonth: '2026-11', authorUserId: w.ctx.chief.actor.userId, createdAt: sys().now })));
    for (const d of ['2026-11-02', '2026-11-03', '2026-11-04']) await worked(pw.unofficial, d, 1, 8);
    await worked(pw.other, '2026-11-02', 2, 12);
    await worked(pw.other, '2026-11-03', 1, 6);
    expect(await expected(pw.unofficial)).toBe(3 * 2_500_00);
    expect(await expected(pw.other)).toBe(3 * 1_800_00);
  });

  it('процентная ставка — null', async () => {
    await requestEmployeeChange(w.ctx.admin, { idempotencyKey: randomUUID(), employeeId: pw.unofficial, kind: 'rate',
      rate: { kind: 'percent', percent: 5, percentBase: 'location_revenue', effectiveFrom: '2026-12-01' } });
    expect(await expected(pw.unofficial)).toBeNull();
  });
});

describe('видимость по payrollView, каждая роль', () => {
  const names = async (ctx: typeof w.ctx.admin) => {
    const r = await listEmployees(ctx);
    return r.ok ? r.data : [];
  };

  it('учредитель и гл. бухгалтер видят всех и ставки', async () => {
    for (const ctx of [w.ctx.admin, w.ctx.chief]) {
      const cards = await names(ctx);
      expect(cards).toHaveLength(4);
      expect(cards.every((c) => c.view === 'full' && c.currentRate !== null)).toBe(true);
    }
  });

  it('управляющий видит только свою точку и без ставок, ИП, условий', async () => {
    const cards = await names(w.ctx.rest1);
    expect(cards.map((c) => c.id).sort()).toEqual([pw.official, pw.unofficial].sort());
    expect(cards.every((c) => c.view === 'to_pay' && c.currentRate === null && c.employerLegalEntityId === null && c.conditions === null)).toBe(true);
    const foreign = await getEmployee(w.ctx.rest1, { employeeId: pw.other });
    expect(!foreign.ok && foreign.error.code).toBe('FORBIDDEN');
    const ok = await getEmployee(w.ctx.rest1, { employeeId: pw.unofficial });
    expect(ok.ok && ok.data.rates).toEqual([]);
  });

  it('бухгалтер по ИП видит только официальных своих ИП, без ставок', async () => {
    const one = await names(w.ctx.ipacc);
    expect(one.map((c) => c.id)).toEqual([pw.official]);
    expect(one[0]).toMatchObject({ view: 'official', currentRate: null });
    // неофициальный с ИП-работодателем тоже не виден бухгалтеру по ИП: его часть — только наличные
    const { employees } = await import('@/db/schema');
    await getDb().update(employees).set({ employerLegalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 }).where(eq(employees.id, pw.unofficial));
    expect((await names(w.ctx.ipacc)).map((c) => c.id)).toEqual([pw.official]);
    expect((await names(w.ctx.ipacc2)).map((c) => c.id)).toEqual([pw.ip3Official]);
    for (const [ctx, id] of [[w.ctx.ipacc, pw.unofficial], [w.ctx.ipacc, pw.ip3Official], [w.ctx.ipacc2, pw.official]] as const) {
      const r = await getEmployee(ctx, { employeeId: id });
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
  });

  it('закупщик, менеджер кассы, приёмщики — ничего, даже по прямой ссылке', async () => {
    for (const ctx of [w.ctx.purchaser, w.ctx.cashman, w.ctx.cashman2, w.ctx.warehouse, w.ctx.cex]) {
      expect(await names(ctx)).toEqual([]);
      const r = await getEmployee(ctx, { employeeId: pw.official });
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
      expect((await listEmployeeRequests(ctx)).ok).toBe(false);
      expect((await listRateArchive(ctx)).ok).toBe(false);
    }
  });

  it('открытие карточки пишется в журнал просмотров; отказ — нет; хэши наружу не выходят', async () => {
    await getEmployee(w.ctx.chief, { employeeId: pw.official });
    await getEmployee(w.ctx.purchaser, { employeeId: pw.official });
    const log = await getDb().select().from(viewLog);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ userId: w.ctx.chief.actor.userId, entity: 'employee', entityId: pw.official });
    const card = await getEmployee(w.ctx.admin, { employeeId: pw.official });
    expect(JSON.stringify(card)).not.toMatch(/hash/i);
  });

  it('заявки: управляющий видит свою точку, архив ставок — только full', async () => {
    const sent = await requestEmployeeChange(w.ctx.rest1, { idempotencyKey: randomUUID(), employeeId: pw.unofficial, kind: 'rate', rate: { kind: 'day', amount: 10_00, effectiveFrom: '2026-12-10' } });
    expect(sent.ok).toBe(true);
    const mine = await listEmployeeRequests(w.ctx.rest1, { status: ['submitted'] });
    expect(mine.ok && mine.data.map((r) => r.employeeId)).toEqual([pw.unofficial]);
    const other = await listEmployeeRequests(w.ctx.rest2, { status: ['submitted'] });
    expect(other.ok && other.data).toHaveLength(0);
    const manager = await listRateArchive(w.ctx.rest1);
    expect(!manager.ok && manager.error.code).toBe('FORBIDDEN');
  });
});
