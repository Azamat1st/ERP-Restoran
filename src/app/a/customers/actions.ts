'use server';

import { err } from '@/domain/platform/result';
import type { Ctx, Result } from '@/domain/platform/types';
import { addCustomerDebtAdjustment, createCustomer, setCustomerActive, setCustomerPrices, updateCustomer } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Действия справочника покупателей и цен: сессия → команда домена → `Result`. Права проверяет домен. */
const run = <I, O>(name: string, command: (ctx: Ctx, input: I) => Promise<Result<O>>) => (input: I) =>
  guardAction(name, async () => {
    const ctx = await currentCtx();
    return ctx ? command(ctx, input) : err('UNAUTHENTICATED');
  });

export const createCustomerAction = run('sales.customer.create', createCustomer);
export const updateCustomerAction = run('sales.customer.update', updateCustomer);
export const setCustomerActiveAction = run('sales.customer.active', setCustomerActive);
export const setCustomerPricesAction = run('sales.prices.set', setCustomerPrices);
export const addCustomerDebtAdjustmentAction = run('sales.debt.adjust', addCustomerDebtAdjustment);
