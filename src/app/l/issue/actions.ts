'use server';

import { issueToWorker, type IssueInput } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Выдача работнику: action только зовёт команду movement (права, точка, PIN — там). Сессию только читает — без перерисовки посреди PIN.
export async function issueAction(input: IssueInput) {
  return guardAction('movement.issue', async () => {
    const ctx = await currentCtx();
    return ctx ? issueToWorker(ctx, input) : err('UNAUTHENTICATED');
  });
}
