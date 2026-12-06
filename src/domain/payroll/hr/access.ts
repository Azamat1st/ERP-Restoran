// Доступ к кадровым данным (M.3.8, M.3.9): единственное место решения «можно ли этому человеку кадровый блок этого сотрудника».
// Основа — видимость карточки (`payrollView`: бух. по ИП видит только официальных сотрудников своих ИП, управляющий — свою точку)
// плюс право `hr.*` из матрицы. Чужой сотрудник для бухгалтера — FORBIDDEN, как и по прямой ссылке на карточку.
import { eq } from 'drizzle-orm';
import { employees, hrDocuments, viewLog } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { fail } from '@/domain/ledger/failure';
import { withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { businessToday, isForeignCitizenship, locationOfEmployee, monthOf } from '../shared';
import { payrollView } from '../view';
import type { HrAccess } from './types';

export type HrPerm = 'hr.docs.upload' | 'hr.docs.view' | 'hr.mvd.mark';
/** Правка кадровых дат (договор, патент) — тот же круг людей, что и отметка МВД: гл. бухгалтер и бух. по ИП своих ИП. */
export const HR_EDIT_PERM: HrPerm = 'hr.mvd.mark';
type EmployeeRow = typeof employees.$inferSelect;

async function mayUse(tx: Tx, ctx: Ctx, employee: EmployeeRow, perm: HrPerm): Promise<boolean> {
  const locationId = await locationOfEmployee(tx, employee.id, monthOf(await businessToday(ctx.now)));
  const subject = { employment: employee.employment, employerLegalEntityId: employee.employerLegalEntityId, locationId };
  if (!payrollView(ctx.actor, subject)) return false;
  return can(ctx.actor, perm, { locationId, legalEntityId: employee.employerLegalEntityId ?? undefined });
}

/** Внутренняя: сотрудник, если право есть; иначе бросает NOT_FOUND или FORBIDDEN. */
export async function requireHrAccess(tx: Tx, ctx: Ctx, employeeId: Id, perm: HrPerm): Promise<EmployeeRow> {
  const [employee] = await tx.select().from(employees).where(eq(employees.id, employeeId));
  if (!employee) fail('NOT_FOUND', 'payroll.err.employeeNotFound');
  if (!(await mayUse(tx, ctx, employee, perm))) fail('FORBIDDEN');
  return employee;
}

/** Внутренняя: что показывать в кадровом блоке карточки. Без прав на сотрудника — всё `false`. */
export async function hrAccessOf(tx: Tx, ctx: Ctx, employee: EmployeeRow): Promise<HrAccess> {
  const [canUpload, canView, canEdit] = await Promise.all([mayUse(tx, ctx, employee, 'hr.docs.upload'), mayUse(tx, ctx, employee, 'hr.docs.view'),
    mayUse(tx, ctx, employee, HR_EDIT_PERM)]);
  return { canUpload, canView, canEdit, isForeign: isForeignCitizenship(employee.citizenship) };
}

/**
 * Для модуля `files`: можно ли отдать файл кадрового документа. Право — на просмотр кадровых документов этого сотрудника
 * (загрузивший файл управляющий его не получает, M-87); каждая отданная отдача — запись в журнал просмотров (M-85).
 */
export async function openHrFile(ctx: Ctx, fileId: Id): Promise<boolean> {
  return withTx(async (tx) => {
    const [doc] = await tx.select().from(hrDocuments).where(eq(hrDocuments.fileId, fileId));
    if (!doc) return false;
    const [employee] = await tx.select().from(employees).where(eq(employees.id, doc.employeeId));
    if (!employee || !(await mayUse(tx, ctx, employee, 'hr.docs.view'))) return false;
    await tx.insert(viewLog).values({ userId: ctx.actor.userId, entity: 'hr_document', entityId: doc.id, at: ctx.now });
    return true;
  });
}
