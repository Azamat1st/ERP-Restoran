'use server';

import { revalidatePath } from 'next/cache';
import { issueFromMainCash } from '@/domain/cash';
import { addEmployeeDebt, cancelPayout, decideDismissal, markSignatureReceived, payCash, prepareDismissal } from '@/domain/payroll';
import { err } from '@/domain/platform/result';
import type { Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Выплаты видны на /a/payroll, в ведомости точки, карточке сотрудника и «Где деньги». */
const refresh = () => { revalidatePath('/a/payroll'); revalidatePath('/a'); revalidatePath('/l/staff'); revalidatePath('/employee/[id]', 'page'); revalidatePath('/a/money'); };

/** `currentCtx`, а не `actionCtx`: страница перерисовывается без сброса форм (CLAUDE.md). */
function run<T>(name: string, fn: (ctx: NonNullable<Awaited<ReturnType<typeof currentCtx>>>) => Promise<Result<T>>) {
  return guardAction(name, async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await fn(ctx);
    if (result.ok) refresh();
    return result;
  });
}

export async function payCashAction(input: Parameters<typeof payCash>[1]) {
  return run('payroll.payCash', (ctx) => payCash(ctx, input));
}
export async function cancelPayoutAction(input: Parameters<typeof cancelPayout>[1]) {
  return run('payroll.cancelPayout', (ctx) => cancelPayout(ctx, input));
}
export async function markSignatureAction(input: Parameters<typeof markSignatureReceived>[1]) {
  return run('payroll.markSignature', (ctx) => markSignatureReceived(ctx, input));
}
export async function prepareDismissalAction(input: Parameters<typeof prepareDismissal>[1]) {
  return run('payroll.prepareDismissal', (ctx) => prepareDismissal(ctx, input));
}
export async function decideDismissalAction(input: Parameters<typeof decideDismissal>[1]) {
  return run('payroll.decideDismissal', (ctx) => decideDismissal(ctx, input));
}
export async function addEmployeeDebtAction(input: Parameters<typeof addEmployeeDebt>[1]) {
  return run('payroll.addEmployeeDebt', (ctx) => addEmployeeDebt(ctx, input));
}
/** Зарплатный аванс — выдача из главной кассы с назначением «salary_advance» (M-102); проверку 50% и тревогу делает команда кассы. */
export async function issueSalaryAdvanceAction(input: { idempotencyKey: string; employeeId: string; month: string; amount: number; acknowledged?: boolean }) {
  return run('payroll.issueSalaryAdvance', (ctx) => issueFromMainCash(ctx, { ...input, purpose: 'salary_advance' }));
}
