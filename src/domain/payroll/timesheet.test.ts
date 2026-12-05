import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, timesheetEntries } from '@/db/schema';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import { runTimesheetCheck } from './register';
import { closeTimesheet, getTimesheetDay, listClosedTimesheetEdits, recordTimesheet, timesheetDayStatus, transferEmployee } from './index';

let w: World;
let pw: PayrollWorld;
const DEC4 = new Date('2026-12-04T07:00:00Z');
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(DEC4);
  pw = await makePayrollWorld(w);
});

const day = (over: Partial<Parameters<typeof recordTimesheet>[1]> = {}) => ({ idempotencyKey: randomUUID(), locationId: w.loc.rest1, workDate: '2026-12-03',
  entries: [{ employeeId: pw.official, shifts: 1, hours: 8 }, { employeeId: pw.unofficial, shifts: 1, hours: 10, pieces: 0 }], ...over });
const status = (locationId: string | null, date = '2026-12-03') => getDb().transaction((tx) => timesheetDayStatus(tx, { locationId, date }));

describe('запись дня', () => {
  it('управляющий пишет табель своей точки; чужая точка, офис и роли без права — FORBIDDEN', async () => {
    expect((await recordTimesheet(w.ctx.rest1, day())).ok).toBe(true);
    for (const [ctx, locationId] of [[w.ctx.rest1, w.loc.rest2], [w.ctx.rest1, null], [w.ctx.rest2, w.loc.rest1], [w.ctx.purchaser, w.loc.rest1],
      [w.ctx.cashman, w.loc.rest1], [w.ctx.ipacc, w.loc.rest1]] as const) {
      const r = await recordTimesheet(ctx, day({ locationId }));
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
    expect((await recordTimesheet(w.ctx.chief, day({ locationId: w.loc.rest2, entries: [{ employeeId: pw.other, shifts: 1, hours: 9 }] }))).ok).toBe(true);
  });

  it('повтор ключа не добавляет строк; чужой автор с тем же ключом — CONFLICT; будущая дата и дубль сотрудника — отказ', async () => {
    const input = day();
    await recordTimesheet(w.ctx.rest1, input);
    const again = await recordTimesheet(w.ctx.rest1, input);
    expect(again.ok && again.replayed).toBe(true);
    expect(await getDb().select().from(timesheetEntries)).toHaveLength(2);
    const taken = await recordTimesheet(w.ctx.chief, input);
    expect(!taken.ok && taken.error).toMatchObject({ code: 'CONFLICT', messageKey: 'ledger.idempotencyKeyTaken' });
    const future = await recordTimesheet(w.ctx.rest1, day({ workDate: '2026-12-05' }));
    expect(!future.ok && future.error.fields).toMatchObject({ workDate: 'payroll.err.futureDate' });
    const twice = await recordTimesheet(w.ctx.rest1, day({ entries: [{ employeeId: pw.official, shifts: 1, hours: 8 }, { employeeId: pw.official, shifts: 1, hours: 8 }] }));
    expect(!twice.ok && twice.error.fields).toMatchObject({ entries: 'payroll.err.duplicateEmployee' });
  });

  it('действует последняя запись дня; состояние дня: пусто → частично → заполнено; точка без людей — «не требуется»', async () => {
    expect(await status(w.loc.rest1)).toMatchObject({ status: 'empty', total: 2, marked: 0 });
    await recordTimesheet(w.ctx.rest1, day({ entries: [{ employeeId: pw.official, shifts: 1, hours: 8 }] }));
    expect(await status(w.loc.rest1)).toMatchObject({ status: 'partial', marked: 1 });
    await recordTimesheet(w.ctx.rest1, day({ entries: [{ employeeId: pw.official, shifts: 0, hours: 0 }, { employeeId: pw.unofficial, shifts: 1, hours: 6 }] }));
    expect(await status(w.loc.rest1)).toMatchObject({ status: 'filled', marked: 2 });
    const screen = await getTimesheetDay(w.ctx.rest1, { locationId: w.loc.rest1, date: '2026-12-03' });
    expect(screen.ok && screen.data.days.find((d) => d.employeeId === pw.official)).toMatchObject({ shifts: 0, hours: 0 });
    expect(await status(w.loc.warehouse)).toMatchObject({ status: 'not_required' });
    const foreign = await getTimesheetDay(w.ctx.rest1, { locationId: w.loc.rest2, date: '2026-12-03' });
    expect(!foreign.ok && foreign.error.code).toBe('FORBIDDEN');
  });

  it('«Офис»: табель ведёт гл. бухгалтер', async () => {
    await transferEmployee(w.ctx.admin, { idempotencyKey: randomUUID(), employeeId: pw.unofficial, toLocationId: null, fromMonth: '2026-12' });
    expect((await recordTimesheet(w.ctx.chief, day({ locationId: null, entries: [{ employeeId: pw.unofficial, shifts: 1, hours: 8 }] }))).ok).toBe(true);
    expect(await status(null)).toMatchObject({ status: 'filled', total: 1 });
  });
});

describe('закрытие месяца', () => {
  const close = (ctx = w.ctx.rest1, locationId: string | null = w.loc.rest1, month = '2026-12') => closeTimesheet(ctx, { locationId, month });

  it('пока месяц не закончился — VALIDATION; потом закрывает управляющий своей точки, повтор тот же', async () => {
    const early = await close();
    expect(!early.ok && early.error.fields).toMatchObject({ month: 'payroll.err.monthNotEnded' });
    w.setNow(new Date('2027-01-02T07:00:00Z'));
    const first = await close();
    const second = await close();
    expect(first.ok && second.ok && first.data.closedId === second.data.closedId && second.replayed).toBe(true);
    for (const ctx of [w.ctx.rest2, w.ctx.purchaser, w.ctx.cashman]) {
      const r = await close(ctx);
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
  });

  it('после закрытия управляющий пишет с отказом, гл. бухгалтер — только с причиной, правка видна списком', async () => {
    await recordTimesheet(w.ctx.rest1, day());
    w.setNow(new Date('2027-01-02T07:00:00Z'));
    await close();
    const manager = await recordTimesheet(w.ctx.rest1, day());
    expect(!manager.ok && manager.error).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.periodClosed' });
    const noReason = await recordTimesheet(w.ctx.chief, day());
    expect(!noReason.ok && noReason.error.fields).toMatchObject({ reason: 'payroll.err.reasonRequired' });
    const fixed = await recordTimesheet(w.ctx.chief, day({ reason: 'ошибка в часах', entries: [{ employeeId: pw.official, shifts: 1, hours: 7 }] }));
    expect(fixed.ok && fixed.data.closedEdit).toBe(true);
    const list = await listClosedTimesheetEdits(w.ctx.admin);
    expect(list.ok && list.data).toMatchObject([{ employeeName: '[демо] Сотрудник официальный', hours: 7, reason: 'ошибка в часах' }]);
    const denied = await listClosedTimesheetEdits(w.ctx.rest1);
    expect(!denied.ok && denied.error.code).toBe('FORBIDDEN');
  });
});

describe('тревога «табель не закрыт»', () => {
  const open = () => getDb().select().from(alerts).where(eq(alerts.type, 'timesheet_not_closed'));
  const check = (at: string) => getDb().transaction((tx) => runTimesheetCheck(tx, { now: new Date(at) }));

  it('до 3-го тихо, после — по точкам с сотрудниками; закрытие гасит тревогу', async () => {
    expect(await check('2027-01-03T07:00:00Z')).toBe(0);
    expect(await check('2027-01-04T07:00:00Z')).toBe(2);
    expect(await check('2027-01-04T08:00:00Z')).toBe(0);
    expect(await open()).toHaveLength(2);
    w.setNow(new Date('2027-01-04T07:00:00Z'));
    await closeTimesheet(w.ctx.rest1, { locationId: w.loc.rest1, month: '2026-12' });
    expect((await open()).filter((a) => a.status === 'open')).toHaveLength(1);
  });
});
