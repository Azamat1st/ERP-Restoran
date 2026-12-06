'use server';

import { type MarkTourInput, markTourSeen, resetTours } from '@/domain/identity';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// currentCtx, а не actionCtx: actionCtx продлевает cookie сессии, и смена cookie перерисовала бы экран под экскурсией.

/** Отметка экскурсии у себя: «просмотрена» или «пропущена». */
export async function markTourAction(input: MarkTourInput) {
  return guardAction('identity.markTourSeen', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    return markTourSeen(ctx, input);
  });
}

/** Профиль → «Пройти знакомство заново»: стирает свои отметки. */
export async function resetToursAction() {
  return guardAction('identity.resetTours', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    return resetTours(ctx);
  });
}
