'use server';

import { revalidatePath } from 'next/cache';
import {
  cancelTransfer, closeTimesheet, commitEmployeesImport, decideEmployeeRequest, linkEmployeeAccount, previewEmployeesImport, recordTimesheet,
  requestEmployeeChange, resubmitEmployeeRequest, submitEmployee, transferEmployee,
  type EmployeeChangeInput, type HireInput,
} from '@/domain/payroll';
import { err } from '@/domain/platform/result';
import type { Id, Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

type CtxFn<T> = Parameters<typeof withCtx<T>>[1];

/** Общий каркас: ctx из сессии (`currentCtx` — /a пускает и гл. бухгалтера), без сессии — UNAUTHENTICATED. */
function withCtx<T>(name: string, run: (ctx: NonNullable<Awaited<ReturnType<typeof currentCtx>>>) => Promise<Result<T>>) {
  return guardAction(name, async () => {
    const ctx = await currentCtx();
    return ctx ? run(ctx) : err('UNAUTHENTICATED');
  });
}

/** Экраны, на которых виден результат: список, карточка, табель. */
const refresh = () => {
  revalidatePath('/a/payroll');
  revalidatePath('/l/staff');
  revalidatePath('/l/timesheet');
  revalidatePath('/employee/[id]', 'page');
};

async function done<T>(name: string, run: CtxFn<T>) {
  const response = await withCtx(name, run);
  if ('ok' in response && response.ok) refresh();
  return response;
}

export async function submitEmployeeAction(input: HireInput) {
  return done('payroll.submitEmployee', (ctx) => submitEmployee(ctx, input));
}
export async function decideRequestAction(input: { requestId: Id; decision: 'check' | 'approve' | 'return' | 'reject'; comment?: string }) {
  return done('payroll.decideRequest', (ctx) => decideEmployeeRequest(ctx, input));
}
export async function resubmitRequestAction(input: { requestId: Id }) {
  return done('payroll.resubmitRequest', (ctx) => resubmitEmployeeRequest(ctx, input));
}
export async function recordTimesheetAction(input: Parameters<typeof recordTimesheet>[1]) {
  return done('payroll.recordTimesheet', (ctx) => recordTimesheet(ctx, input));
}
export async function closeTimesheetAction(input: Parameters<typeof closeTimesheet>[1]) {
  return done('payroll.closeTimesheet', (ctx) => closeTimesheet(ctx, input));
}
export async function changeEmployeeAction(input: EmployeeChangeInput) {
  return done('payroll.changeEmployee', (ctx) => requestEmployeeChange(ctx, input));
}
export async function transferEmployeeAction(input: Parameters<typeof transferEmployee>[1]) {
  return done('payroll.transferEmployee', (ctx) => transferEmployee(ctx, input));
}
export async function cancelTransferAction(input: { idempotencyKey: string; assignmentId: Id }) {
  return done('payroll.cancelTransfer', (ctx) => cancelTransfer(ctx, input));
}
export async function linkAccountAction(input: { employeeId: Id; userId?: Id | null; workerId?: Id | null }) {
  return done('payroll.linkAccount', (ctx) => linkEmployeeAccount(ctx, input));
}

/** Предпросмотр импорта: файл приходит формой, в базу ничего не пишется. */
export async function previewImportAction(form: FormData) {
  return withCtx('payroll.previewImport', async (ctx) => {
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return err('VALIDATION', 'errors.validation', { fields: { file: 'errors.field.required' } });
    return previewEmployeesImport(ctx, { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  });
}
export async function commitImportAction(input: Parameters<typeof commitEmployeesImport>[1]) {
  return done('payroll.commitImport', (ctx) => commitEmployeesImport(ctx, input));
}
