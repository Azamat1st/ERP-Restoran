'use server';

import { revalidatePath } from 'next/cache';
import { markNotificationsRead } from '@/domain/alerts';
import { actionCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** «Прочитать все» — только свои уведомления (команда фильтрует по получателю). */
export async function markAllReadAction() {
  return guardAction('notifications.readAll', async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await markNotificationsRead(ctx.data, { ids: 'all' });
    if (result.ok) revalidatePath('/', 'layout');
    return result;
  });
}
