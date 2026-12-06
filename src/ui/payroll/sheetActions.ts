'use server';

import { revalidatePath } from 'next/cache';
import { addAdjustment, decideAdjustment, setSheetStatus } from '@/domain/payroll';
import { err } from '@/domain/platform/result';
import type { Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Ведомость видна на /a/payroll и на вкладке «К выдаче» управляющего. */
const refresh = () => { revalidatePath('/a/payroll'); revalidatePath('/a'); revalidatePath('/l/staff'); };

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

export async function setSheetStatusAction(input: Parameters<typeof setSheetStatus>[1]) {
  return run('payroll.setSheetStatus', (ctx) => setSheetStatus(ctx, input));
}
export async function addAdjustmentAction(input: Parameters<typeof addAdjustment>[1]) {
  return run('payroll.addAdjustment', (ctx) => addAdjustment(ctx, input));
}
export async function decideAdjustmentAction(input: Parameters<typeof decideAdjustment>[1]) {
  return run('payroll.decideAdjustment', (ctx) => decideAdjustment(ctx, input));
}
