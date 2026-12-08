// Аудит 2026-12 (вторая проверка, ref-goods): воспроизведение ACC-10. Сотрудник подтвердил аванс своим PIN на телефоне управляющего; управляющий ушёл
// со страницы смены (ссылка «Табель за день» — router.push, ShiftForm.tsx:120) и вернулся. Страница собирает форму заново из черновика сервера:
// fromLines(shift.lines) (ShiftForm.tsx:44). Подтверждение на сервере цело (shift_pin_confirmations; при сдаче строка получит pinConfirmed = true —
// src/domain/cash/shift.test.ts, «PIN работника подтверждает аванс…»), но форме его никто не отдаёт: ShiftState его не несёт, а fromLines пишет
// pinConfirmed: false (model.ts:99) — экран вместо «Подтверждено PIN» снова показывает кнопку и зовёт сотрудника второй раз.
// Тест утверждает ПРАВИЛЬНОЕ поведение и сейчас красный. См. scratchpad/audit/ref-goods.md.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { confirmAdvancePin, getShiftForm, openShift, saveShiftDraft, type ShiftLineInput } from '@/domain/cash';
import { linkEmployeeAccount } from '@/domain/payroll';
import { makeWorld, REST_WORKER_PIN, resetDb, type World } from '@/testkit';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { fromLines } from './model';

let w: World;
let pw: PayrollWorld;
const DEC4 = new Date('2026-12-04T07:00:00Z');
const DAY = '2026-12-04';
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(DEC4);
  pw = await makePayrollWorld(w);
  // у сотрудника есть доступ с PIN: карточка связана с работником точки
  must(await linkEmployeeAccount(w.ctx.chief, { employeeId: pw.unofficial, workerId: w.workers.rest1Worker.id }));
});

describe('ACC-10: аванс, подтверждённый PIN, после ухода со страницы смены и возврата', () => {
  it('форма, собранная заново из черновика сервера, показывает аванс подтверждённым', async () => {
    // Arrange: смена открыта, аванс 5 000 ₽ внесён, сотрудник ввёл PIN, форма сохранила черновик на сервере (saveDraftAction через секунду после ввода)
    const { shiftId } = must(await openShift(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, kind: 'single', openedCount: 0 }));
    const lines: ShiftLineInput[] = [{ kind: 'advance', employeeId: pw.unofficial, month: '2026-12', amount: 5_000_00 }];
    must(await confirmAdvancePin(w.ctx.rest1, { shiftId, employeeId: pw.unofficial, pin: REST_WORKER_PIN }));
    must(await saveShiftDraft(w.ctx.rest1, { shiftId, payload: { lines } }));

    // Act: возврат на /l/report — страница читает getShiftForm и строит состояние формы так же, как ShiftForm.tsx:44
    const form = must(await getShiftForm(w.ctx.rest1, { locationId: w.loc.rest1, businessDate: DAY }));
    const shift = form.shifts.find((s) => s.id === shiftId);
    const state = fromLines(shift?.lines ?? []);

    // Assert: у сотрудника есть PIN (экран рисует отметку или кнопку — Extras.tsx:115), аванс на месте и остаётся подтверждённым
    expect(form.refs.employees.find((e) => e.id === pw.unofficial)?.hasPin).toBe(true);
    expect(state.advances).toHaveLength(1);
    expect(state.advances[0]).toMatchObject({ employeeId: pw.unofficial, amount: 5_000_00, pinConfirmed: true });
  });
});
