'use server';

import { type OutputInput, recordOutput } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

export async function outputAction(input: OutputInput) {
  return guardAction('movement.output', async () => {
    const ctx = await currentCtx();
    return ctx ? recordOutput(ctx, input) : err('UNAUTHENTICATED');
  });
}
