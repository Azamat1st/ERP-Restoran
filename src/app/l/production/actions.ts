'use server';

import { recordProduction } from '@/domain/production';
import type { ProductionInput } from '@/domain/production/types';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

export async function productionAction(input: ProductionInput) {
  return guardAction('production.run', async () => {
    const ctx = await currentCtx();
    return ctx ? recordProduction(ctx, input) : err('UNAUTHENTICATED');
  });
}
