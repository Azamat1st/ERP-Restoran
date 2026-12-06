'use server';

import { revalidatePath } from 'next/cache';
import { closeBankWeek, reconcileWeek, type ReconcileSubjectInput } from '@/domain/bank';
import type { Ctx, Result } from '@/domain/platform/types';
import { actionCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Server actions сверок и недели банка: права, период и допуск проверяет домен.
async function run<T>(name: string, fn: (ctx: Ctx) => Promise<Result<T>>) {
  return guardAction(name, async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await fn(ctx.data);
    if (result.ok) { revalidatePath('/a', 'layout'); revalidatePath('/ip', 'layout'); }
    return result;
  });
}

export async function reconcileAction(weekStart: string, subject: ReconcileSubjectInput, lineIds: string[], idempotencyKey: string) {
  return run('reconcileWeek', (ctx) => reconcileWeek(ctx, { weekStart, subject, lineIds, idempotencyKey }));
}

/** `legalEntityIds` пуст — закрытие по своим ИП (бухгалтер по ИП) или последнее закрытие (гл. бухгалтер, учредитель). */
export async function closeWeekAction(weekStart: string, legalEntityIds?: string[]) {
  return run('closeBankWeek', (ctx) => closeBankWeek(ctx, { weekStart, legalEntityIds }));
}
