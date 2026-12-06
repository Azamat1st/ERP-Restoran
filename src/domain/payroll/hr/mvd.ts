// Уведомление в МВД (M-99): иностранный сотрудник, срок — `mvdNoticeWorkDays` рабочих дней от даты приёма; отметку ставит бух. по ИП или гл. бухгалтер.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { employees } from '@/db/schema';
import { autoClose } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Result } from '@/domain/platform/types';
import { businessToday, isForeignCitizenship } from '../shared';
import { HR_EDIT_PERM, requireHrAccess } from './access';
import { addWorkDays, isCalendarDate } from './dates';
import { mvdAlertKey } from './keys';

type EmployeeRow = typeof employees.$inferSelect;

/** Последний день срока уведомления; `null` — не иностранец или нет даты приёма. Просрочка — со следующего дня. */
export async function mvdDeadlineOf(employee: Pick<EmployeeRow, 'citizenship' | 'hireDate'>): Promise<LocalDate | null> {
  if (!isForeignCitizenship(employee.citizenship) || !employee.hireDate) return null;
  return addWorkDays(employee.hireDate, (await getSettings()).thresholds.mvdNoticeWorkDays);
}

/** Внутренняя: ставит или исправляет отметку, пишет событие и закрывает тревогу. Зовёт и команда, и кнопка тревоги. */
export async function applyMvdMark(tx: Tx, ctx: Ctx, employee: EmployeeRow, date: LocalDate): Promise<{ changed: boolean }> {
  if (!isForeignCitizenship(employee.citizenship)) fail('VALIDATION', 'hr.err.notForeign');
  if (!isCalendarDate(date)) fail('VALIDATION', 'errors.field.invalid', { date: 'errors.field.invalid' });
  if (date > (await businessToday(ctx.now))) fail('VALIDATION', 'errors.field.invalid', { date: 'hr.err.dateInFuture' });
  if (employee.mvdNotifiedOn === date) return { changed: false };
  await tx.update(employees).set({ mvdNotifiedOn: date }).where(eq(employees.id, employee.id));
  await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: employee.id, kind: employee.mvdNotifiedOn ? 'mvd_notice_corrected' : 'mvd_notice_marked',
    data: { date, before: employee.mvdNotifiedOn } });
  await autoClose(tx, { dedupeKey: mvdAlertKey(employee.id), reasonKey: 'hr.alert.closed.mvdMarked', at: ctx.now });
  return { changed: true };
}

/** Дата из поля комментария тревоги: ГГГГ-ММ-ДД или ДД.ММ.ГГГГ; нет такой даты — `null`. */
export function parseMvdDateInput(text: string | null | undefined): LocalDate | null {
  const raw = (text ?? '').trim();
  const dotted = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw);
  const iso = dotted ? `${dotted[3]}-${dotted[2]}-${dotted[1]}` : raw;
  return isCalendarDate(iso) ? iso : null;
}

const markSchema = z.object({ employeeId: z.uuid('errors.field.invalid'), date: z.string() });

/** Команда: «Уведомление в МВД отправлено» с датой. Повтор той же даты ничего не меняет; другая дата — исправление, оно пишется в историю. */
export async function markMvdNotice(ctx: Ctx, input: { employeeId: Id; date: LocalDate }): Promise<Result<{ changed: boolean }>> {
  const parsed = markSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const employee = await requireHrAccess(tx, ctx, parsed.data.employeeId, HR_EDIT_PERM);
    return ok(await applyMvdMark(tx, ctx, employee, parsed.data.date));
  }));
}
