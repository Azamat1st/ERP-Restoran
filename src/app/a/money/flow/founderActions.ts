'use server';

import { revalidatePath } from 'next/cache';
import { cancelPlannedPayment, createFounderPayout, createPlannedPayment, decideFounderPayout, setFounderShares, settlePlannedPayment } from '@/domain/money/founders';
import { err } from '@/domain/platform/result';
import type { Ctx, Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Действия вкладок «Выплаты учредителям», «Прибыль» и «Плановые платежи»: сессия → команда домена. `currentCtx`, а не `actionCtx`: смена cookie в action сбросила бы форму.
const run = <I, O>(name: string, command: (ctx: Ctx, input: I) => Promise<Result<O>>) => (input: I) =>
  guardAction(name, async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await command(ctx, input);
    if (result.ok) revalidatePath('/a/money/flow');
    return result;
  });

export const createPayoutAction = run('founders.createPayout', createFounderPayout);
export const decidePayoutAction = run('founders.decidePayout', decideFounderPayout);
export const createPlannedAction = run('founders.createPlanned', createPlannedPayment);
export const settlePlannedAction = run('founders.settlePlanned', settlePlannedPayment);
export const cancelPlannedAction = run('founders.cancelPlanned', cancelPlannedPayment);
export const setSharesAction = run('founders.setShares', setFounderShares);
