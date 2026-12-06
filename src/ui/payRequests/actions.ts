'use server';

import { cancelPaymentRequest, createPaymentRequest, decidePaymentRequest, markRequestSent } from '@/domain/payables';
import { err } from '@/domain/platform/result';
import type { Ctx, Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Действия экрана заявок на оплату: сессия → команда домена → `Result`. Права и область проверяет домен. */
const run = <I, O>(name: string, command: (ctx: Ctx, input: I) => Promise<Result<O>>) => (input: I) =>
  guardAction(name, async () => {
    const ctx = await currentCtx();
    return ctx ? command(ctx, input) : err('UNAUTHENTICATED');
  });

export const createRequestAction = run('payRequests.create', createPaymentRequest);
export const decideRequestAction = run('payRequests.decide', decidePaymentRequest);
export const markSentAction = run('payRequests.markSent', markRequestSent);
export const cancelRequestAction = run('payRequests.cancel', cancelPaymentRequest);
