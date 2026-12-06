'use server';

import { recordCutting } from '@/domain/production';
import type { CuttingInput } from '@/domain/production/types';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

export async function cuttingAction(input: CuttingInput) {
  return guardAction('production.cutting', async () => {
    const ctx = await currentCtx();
    return ctx ? recordCutting(ctx, input) : err('UNAUTHENTICATED');
  });
}
