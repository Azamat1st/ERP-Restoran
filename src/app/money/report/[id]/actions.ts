'use server';

import { decideShortage } from '@/domain/cash';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Решение по недостаче смены: «Списать» или «Удержать» (гл. бухгалтер, учредитель — права проверяет домен). */
export async function decideShortageAction(input: Parameters<typeof decideShortage>[1]) {
  return guardAction('cash.decideShortage', async () => {
    const ctx = await currentCtx();
    return ctx ? decideShortage(ctx, input) : err('UNAUTHENTICATED');
  });
}
