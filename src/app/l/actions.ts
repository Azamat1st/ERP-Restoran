'use server';

import { cancelRequest, closeRequestRemainder, createRequest, type CreateRequestInput, ship, type ShipInput } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Server actions заявок и отгрузок: только зовут команды movement (права, точка, PIN — там) и возвращают их Result.
// Сессию только читают: обновление cookie перерисовало бы страницу посреди шага «Кто везёт».

export async function createRequestAction(input: CreateRequestInput) {
  return guardAction('movement.createRequest', async () => {
    const ctx = await currentCtx();
    return ctx ? createRequest(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function cancelRequestAction(input: { requestId: Id; reason: string | null }) {
  return guardAction('movement.cancelRequest', async () => {
    const ctx = await currentCtx();
    return ctx ? cancelRequest(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function closeRequestRemainderAction(input: { requestId: Id; reason: string }) {
  return guardAction('movement.closeRequestRemainder', async () => {
    const ctx = await currentCtx();
    return ctx ? closeRequestRemainder(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function shipAction(input: ShipInput) {
  return guardAction('movement.ship', async () => {
    const ctx = await currentCtx();
    return ctx ? ship(ctx, input) : err('UNAUTHENTICATED');
  });
}
