// Аудит 2026-12 (вторая проверка, ref-cash): встречный тест к MONEY-5 — заявлено «ни списать, ни удержать после закрытия недели»;
// проверяем вторую половину: «Удержать» теми же командами, что кнопки тревоги и экрана. См. scratchpad/audit/ref-cash.md.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { closeBankWeek } from '@/domain/bank';
import { postOpeningBalance } from '@/domain/money';
import { decideEmployeeRequest, submitEmployee } from '@/domain/payroll';
import { REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { makePayrollWorld } from '@/testkit/payrollWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import { confirmCashTransfer, countShiftClose, createCashHandover, createCashPickup, decideShortage, decideTransferShortage, openShift, submitShift, type ShiftLineInput } from './index';

let w: World;
const key = () => randomUUID();
type Outcome = { ok: boolean; data?: unknown; error?: { code: string; messageKey?: string } };
const outcome = (r: Outcome) => (r.ok ? 'OK' : `${r.error?.code} ${r.error?.messageKey}`);
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};
const rows = async <T>(query: ReturnType<typeof sql>): Promise<T[]> => (await getDb().execute(query)).rows as T[];
const debtOf = async (employeeId: string): Promise<number> =>
  Number((await rows<{ debt: string }>(sql`select coalesce(sum(amount_delta), 0)::bigint as debt from employee_debt_entries where employee_id = ${employeeId}::uuid`))[0].debt);
const WEEK = '2026-11-30';

async function closeWeek() {
  w.setNow(new Date('2026-12-08T04:00:00Z'));
  must(await closeBankWeek(w.ctx.ipacc, { weekStart: WEEK }));
  must(await closeBankWeek(w.ctx.ipacc2, { weekStart: WEEK }));
  must(await closeBankWeek(w.ctx.chief, { weekStart: WEEK }));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-01T04:00:00Z'));
});

describe('MONEY-5 (встречный): «Удержать» после закрытия недели', () => {
  it('недостачу смены можно удержать с сотрудника и после закрытия недели — тупик только у «Списать»', async () => {
    // Arrange: смена с недостачей 500 ₽, неделя закрыта — как в тесте первого проверяющего
    const pw = await makePayrollWorld(w);
    const lines: ShiftLineInput[] = [{ kind: 'revenue_cash', amount: 100_000 }];
    const opened = must(await openShift(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, kind: 'single', openedCount: 0 })) as { shiftId: string };
    must(await countShiftClose(w.ctx.rest1, { shiftId: opened.shiftId, closingCount: 50_000, lines, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
    must(await submitShift(w.ctx.rest1, { shiftId: opened.shiftId, submitKey: key(), lines, diffComment: 'не хватает 500' }));
    await closeWeek();

    // Act
    const decided = await decideShortage(w.ctx.chief, { shiftId: opened.shiftId, decision: 'deduct', employeeId: pw.unofficial });

    // Assert
    expect({ decided: outcome(decided), status: (await rows<{ status: string }>(sql`select status from cash_shortages`))[0].status, debt: await debtOf(pw.unofficial) })
      .toEqual({ decided: 'OK', status: 'deduct', debt: 50_000 });
  });

  it('недостачу по акту приёма в главную кассу можно удержать с менеджера кассы и после закрытия недели', async () => {
    // Arrange: у менеджера кассы есть карточка сотрудника; он сдал 1 000 ₽, в главной кассе насчитали 900 ₽
    const hired = must(await submitEmployee(w.ctx.chief, { idempotencyKey: key(), fullName: '[демо] Менеджер кассы', phone: '+7 900 000-00-09', position: 'Менеджер кассы',
      employment: 'unofficial', locationId: w.loc.rest1, employerLegalEntityId: null, hireDate: '2026-12-01', userId: w.ctx.cashman.actor.userId,
      rate: { kind: 'day', amount: 3_000_00, effectiveFrom: '2026-12-01' } })) as { requestId: string; employeeId: string };
    must(await decideEmployeeRequest(w.ctx.admin, { requestId: hired.requestId, decision: 'approve' }));
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: 100_000 }));
    const pickup = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 100_000 })) as { docId: string };
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.docId }));
    const handover = must(await createCashHandover(w.ctx.cashman, { idempotencyKey: key(), amount: 100_000 })) as { docId: string };
    must(await confirmCashTransfer(w.ctx.chief, { docId: handover.docId, countedByReceiver: 90_000 }));
    await closeWeek();
    const [{ id: transferId }] = await rows<{ id: string }>(sql`select id from cash_transfers where kind = 'handover'`);

    // Act
    const decided = await decideTransferShortage(w.ctx.admin, { transferId, decision: 'deduct' });

    // Assert
    expect({ decided: outcome(decided), debt: await debtOf(hired.employeeId) }).toEqual({ decided: 'OK', debt: 10_000 });
  });
});
