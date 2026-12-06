'use server';

import { runCashCheck } from '@/domain/cash';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Внезапная «Проверка» кассы точки или денег менеджера (гл. бухгалтер, учредитель — права проверяет домен). */
export async function spotCheckAction(input: Parameters<typeof runCashCheck>[1]) {
  return guardAction('cash.spotCheck', async () => {
    const ctx = await currentCtx();
    return ctx ? runCashCheck(ctx, input) : err('UNAUTHENTICATED');
  });
}
