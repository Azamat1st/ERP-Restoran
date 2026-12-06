'use server';

import { revalidatePath } from 'next/cache';
import { addContractPeriod, markMvdNotice, savePatentDetails } from '@/domain/payroll';
import { err } from '@/domain/platform/result';
import type { Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** `currentCtx`, а не `actionCtx`: карточка перерисовывается без сброса форм (CLAUDE.md). */
function run<T>(name: string, fn: (ctx: NonNullable<Awaited<ReturnType<typeof currentCtx>>>) => Promise<Result<T>>) {
  return guardAction(name, async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await fn(ctx);
    if (result.ok) revalidatePath('/employee/[id]', 'page');
    return result;
  });
}

export async function addContractPeriodAction(input: Parameters<typeof addContractPeriod>[1]) {
  return run('hr.addContractPeriod', (ctx) => addContractPeriod(ctx, input));
}
export async function savePatentDetailsAction(input: Parameters<typeof savePatentDetails>[1]) {
  return run('hr.savePatent', (ctx) => savePatentDetails(ctx, input));
}
export async function markMvdNoticeAction(input: Parameters<typeof markMvdNotice>[1]) {
  return run('hr.markMvd', (ctx) => markMvdNotice(ctx, input));
}
