'use server';

import { revalidatePath } from 'next/cache';
import { applyRules, decideBankLine, upsertBankRule, RULE_FLOWS, type DecideBankLineInput } from '@/domain/bank';
import type { Ctx, Result } from '@/domain/platform/types';
import { actionCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

async function run(name: string, fn: (ctx: Ctx) => Promise<Result<unknown>>) {
  return guardAction(name, async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await fn(ctx.data);
    if (result.ok) revalidatePath('/', 'layout');
    return result;
  });
}

export async function decideLineAction(input: DecideBankLineInput) {
  return run('bank.decideLine', (ctx) => decideBankLine(ctx, input));
}
export async function applyRulesAction() {
  return run('bank.applyRules', (ctx) => applyRules(ctx));
}
export async function addRuleAction(input: { idempotencyKey: string; matchInn?: string | null; matchPayee?: string | null; matchWords?: string | null; articleId?: string; flow: string }) {
  const { articleId, flow, ...rest } = input;
  return run('bank.addRule', (ctx) => upsertBankRule(ctx, { ...rest, matchInn: input.matchInn || null, matchPayee: input.matchPayee || null, matchWords: input.matchWords || null,
    flow: flow as (typeof RULE_FLOWS)[number], ...(flow === 'other_income' ? { incomeArticleId: articleId || null } : { articleId: flow === 'expense' ? articleId || null : null }) }));
}
