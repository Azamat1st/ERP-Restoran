'use server';

import { writeOff, type WriteOffInput } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

export async function writeOffAction(input: WriteOffInput) {
  return guardAction('movement.writeOff', async () => {
    const ctx = await currentCtx();
    return ctx ? writeOff(ctx, input) : err('UNAUTHENTICATED');
  });
}
