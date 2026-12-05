'use server';

import { revalidatePath } from 'next/cache';
import { revokeAllSessions } from '@/domain/identity';
import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** «Выйти со всех устройств» (M-4): свои — кроме текущей; чужой учётки — учредитель. Права проверяет домен. Текущая сессия жива, поэтому стирать офлайн-данные не нужно. */
export async function logoutEverywhereAction(input: { userId?: Id }) {
  return guardAction('identity.revokeAllSessions', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await revokeAllSessions(ctx, input);
    if (result.ok) revalidatePath('/profile');
    return result;
  });
}
