'use server';

import { confirmCashTransfer, createCashHandover, createCashPickup, decideMainCashIssue, decideTransferShortage, issueFromMainCash, recordCashAudit, recordManagerExpense, rejectCashTransfer } from '@/domain/cash';
import { err } from '@/domain/platform/result';
import type { Ctx, Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Одна обёртка на все действия передач: сессия → команда домена → `Result`. Права проверяет домен. */
const run = <I, O>(name: string, command: (ctx: Ctx, input: I) => Promise<Result<O>>) => (input: I) =>
  guardAction(name, async () => {
    const ctx = await currentCtx();
    return ctx ? command(ctx, input) : err('UNAUTHENTICATED');
  });

export const pickupAction = run('transfers.pickup', createCashPickup);
export const handoverAction = run('transfers.handover', createCashHandover);
export const auditAction = run('transfers.audit', recordCashAudit);
export const confirmTransferAction = run('transfers.confirm', confirmCashTransfer);
export const rejectTransferAction = run('transfers.reject', rejectCashTransfer);
export const issueAction = run('transfers.issue', issueFromMainCash);
export const decideIssueAction = run('transfers.decideIssue', decideMainCashIssue);
export const decideShortageAction = run('transfers.decideShortage', decideTransferShortage);
export const expenseAction = run('transfers.expense', recordManagerExpense);
