'use server';

import { revalidatePath } from 'next/cache';
import { act, explain } from '@/domain/alerts';
import type { Id } from '@/domain/platform/types';
import { actionCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Server actions карточки тревоги: только зовут команды alerts и возвращают их Result.

export async function actAlertAction(input: { alertId: Id; actionId: string; comment: string | null; employeeUserId: Id | null }) {
  return guardAction('alerts.act', async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await act(ctx.data, input);
    if (result.ok) revalidatePath('/a/alerts');
    return result;
  });
}

export async function explainAlertAction(input: { alertId: Id; text: string }) {
  return guardAction('alerts.explain', async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await explain(ctx.data, input);
    if (result.ok) revalidatePath('/', 'layout');
    return result;
  });
}
