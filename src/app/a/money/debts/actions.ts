'use server';

import { paySupplierFromAdvance, paySupplierFromMainCash, postOpeningSupplierDebt } from '@/domain/payables';
import { err } from '@/domain/platform/result';
import type { Ctx, Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Действия экрана долгов поставщикам: сессия → команда домена → `Result`. Права проверяет домен. */
const run = <I, O>(name: string, command: (ctx: Ctx, input: I) => Promise<Result<O>>) => (input: I) =>
  guardAction(name, async () => {
    const ctx = await currentCtx();
    return ctx ? command(ctx, input) : err('UNAUTHENTICATED');
  });

export const paySupplierAction = run('debts.pay', paySupplierFromMainCash);
export const paySupplierFromAdvanceAction = run('debts.payAdvance', paySupplierFromAdvance);
export const postOpeningDebtAction = run('debts.opening', postOpeningSupplierDebt);
