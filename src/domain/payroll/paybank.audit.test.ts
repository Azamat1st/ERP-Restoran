// Аудит 2026-12 (paybank): находки по зарплате. Каждый тест утверждает правильное поведение; `it.skip` — находка ещё не исправлена.
// Запуск: DATABASE_URL_TEST=postgresql://localhost:5432/erp_audpay_test npx vitest run src/domain/payroll/paybank.audit.test.ts
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts } from '@/db/schema';
import { act } from '@/domain/alerts';
import { issueFromMainCash } from '@/domain/cash';
import { postOpeningBalance } from '@/domain/money';
import { withTx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { addEmployeeDebt, cancelPayout, decideEmployeeRequest, employeeDebtBalance, getPayrollScreen, payCash, previewEmployeesImport, recordTimesheet, setSheetStatus, submitEmployee } from './index';

let w: World;
const DEC = '2026-12'; const JAN = '2027-01';
const DEC20 = new Date('2026-12-20T07:00:00Z');
const key = (): string => randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data as T; };

/** Неофициальный сотрудник «Ресторана 1», принят 01.11.2026 (заявка гл. бухгалтера, решение учредителя). */
async function hire(kind: 'day' | 'monthly', amount: number, name: string, phone: string): Promise<Id> {
  const was = w.ctx.admin.now;
  w.setNow(new Date('2026-11-20T07:00:00Z'));
  const sent = must(await submitEmployee(w.ctx.chief, { idempotencyKey: key(), fullName: name, phone, position: 'Повар', employment: 'unofficial', locationId: w.loc.rest1,
    employerLegalEntityId: null, hireDate: '2026-11-01', rate: { kind, amount, effectiveFrom: '2026-11-01' } }));
  must(await decideEmployeeRequest(w.ctx.admin, { requestId: sent.requestId, decision: 'approve' }));
  w.setNow(was);
  return sent.employeeId;
}
const worked = async (employeeId: Id, month: string, days: number): Promise<void> => {
  for (let d = 1; d <= days; d += 1) {
    must(await recordTimesheet(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, workDate: `${month}-${String(d).padStart(2, '0')}`, entries: [{ employeeId, shifts: 1, hours: 8 }] }));
  }
};
const fund = async (amount: number) => must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'main_cash' }, amount }));
const approve = async (month: string): Promise<void> => {
  must(await setSheetStatus(w.ctx.chief, { locationId: w.loc.rest1, month, to: 'checked', expectedRevision: 0 }));
  must(await setSheetStatus(w.ctx.admin, { locationId: w.loc.rest1, month, to: 'approved', expectedRevision: 1 }));
};
const rowOf = async (employeeId: Id, month: string) => {
  const row = must(await getPayrollScreen(w.ctx.chief, { month })).rows.find((r) => r.employeeId === employeeId);
  if (!row || row.view !== 'full') throw new Error('нет строки ведомости');
  return row;
};
const payMonth = async (month: string): Promise<number> =>
  must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month })).payouts.reduce((s, p) => s + p.amount, 0);

beforeEach(async () => { await resetDb(); w = await makeWorld(); w.setNow(DEC20); });

describe('аудит: зарплата', () => {
  it('PAYBANK-6 «Удержать» у тревоги «аванс выше порога»: за два месяца сотрудник получает ровно начисленное', async () => {
    const id = await hire('monthly', 40_000_00, 'Мария Орлова', '+7 900 111-00-02');
    await fund(500_000_00);
    await worked(id, DEC, 20);
    const ADVANCE = 26_000_00; // порог — 50 % ожидаемой зарплаты 40 000 ₽, превышение 6 000 ₽
    must(await issueFromMainCash(w.ctx.chief, { idempotencyKey: key(), purpose: 'salary_advance', amount: ADVANCE, employeeId: id, month: DEC, acknowledged: true }));
    const [alert] = await getDb().select().from(alerts).where(eq(alerts.type, 'payroll_advance_over_limit'));
    must(await act(w.ctx.chief, { alertId: alert.id, actionId: 'deduct' }));
    const dec = await rowOf(id, DEC);
    await approve(DEC);
    const paidDec = await payMonth(DEC);
    w.setNow(new Date('2027-01-25T07:00:00Z'));
    await worked(id, JAN, 22);
    const jan = await rowOf(id, JAN);

    // превышение удерживается один раз: либо авансом в ведомости месяца, либо долгом «переплата» из следующей — но не дважды
    expect(ADVANCE + paidDec + jan.toPay).toBe(dec.accrued + jan.accrued);
  });

  it.skip('PAYBANK-8 выплата → отмена выплаты → повторная выплата: «к переносу» равно остатку долга сотрудника (нулю)', async () => {
    const id = await hire('day', 1_500_00, 'Иван Петров', '+7 900 111-00-01');
    w.setNow(new Date('2026-11-25T09:00:00Z'));
    must(await addEmployeeDebt(w.ctx.chief, { idempotencyKey: key(), employeeId: id, kind: 'broken_dishes', amount: 1_000_00, comment: 'посуда' }));
    w.setNow(DEC20);
    await worked(id, DEC, 4);
    await fund(50_000_00);
    await approve(DEC);
    const first = must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: DEC }));
    must(await cancelPayout(w.ctx.chief, { payoutId: first.payouts[0].payoutId, reason: 'выдали не тому' }));
    must(await payCash(w.ctx.chief, { idempotencyKey: key(), locationId: w.loc.rest1, month: DEC }));

    const row = await rowOf(id, DEC);
    const debt = await withTx((tx) => employeeDebtBalance(tx, id));
    expect({ debt, carry: row.carry }).toEqual({ debt: 0, carry: 0 });
  });

  it.skip('PAYBANK-15 импорт сотрудников: ставка читается тем же правилом, что и все рубли (`toKopecks`) — «25.000» и «1e5» отклоняются, а не становятся 25 ₽ и 100 000 ₽', async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Сотрудники');
    ws.addRow(['ФИО', 'Телефон', 'Должность', 'Оформление', 'Точка', 'Гражданство', 'Вид ставки', 'Ставка', 'Дата приёма']);
    ws.addRow(['Петров Пётр', '', 'Повар', 'неофициально', '', '', 'оклад', '25.000', '01.11.2026']);
    ws.addRow(['Сидоров Сидор', '', 'Повар', 'неофициально', '', '', 'оклад', '1e5', '01.11.2026']);
    ws.addRow(['Иванов Иван', '', 'Повар', 'неофициально', '', '', 'оклад', '1234,567', '01.11.2026']);
    const preview = must(await previewEmployeesImport(w.ctx.chief, { fileName: 'staff.xlsx', bytes: new Uint8Array(await wb.xlsx.writeBuffer()) }));
    expect({ accepted: preview.rows.map((r) => [r.row, r.rateAmount]), rejected: preview.errors.filter((e) => e.column === 'rateAmount').map((e) => e.row) })
      .toEqual({ accepted: [], rejected: [2, 3, 4] });
  });
});
