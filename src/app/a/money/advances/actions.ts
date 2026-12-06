'use server';

import { checkAdvance, confirmAdvanceReturn, decideAdvanceIssue, issueAdvance, setAdvanceLimit } from '@/domain/payables';
import { err } from '@/domain/platform/result';
import type { Ctx, Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Одна обёртка на действия экрана подотчёта: сессия → команда домена → `Result`. Права проверяет домен. */
const run = <I, O>(name: string, command: (ctx: Ctx, input: I) => Promise<Result<O>>) => (input: I) =>
  guardAction(name, async () => {
    const ctx = await currentCtx();
    return ctx ? command(ctx, input) : err('UNAUTHENTICATED');
  });

export const issueAdvanceAction = run('advances.issue', issueAdvance);
export const decideAdvanceAction = run('advances.decide', decideAdvanceIssue);
export const acceptReturnAction = run('advances.acceptReturn', confirmAdvanceReturn);
export const checkAdvanceAction = run('advances.check', checkAdvance);
export const setLimitAction = run('advances.setLimit', setAdvanceLimit);
