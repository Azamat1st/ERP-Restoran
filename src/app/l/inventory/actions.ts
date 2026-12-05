'use server';

import { cancelInventory, finishInventory, getInventory, type InventoryBlanks, type InventoryCountInput, saveInventoryCounts,
  startInventory } from '@/domain/movement';
import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Server actions инвентаризации: только зовут команды movement (права, точка, статус — там) и возвращают их Result.
// Сессию только читают: обновление cookie перерисовало бы страницу посреди подсчёта.

export async function startInventoryAction(input: { idempotencyKey: string }) {
  return guardAction('movement.startInventory', async () => {
    const ctx = await currentCtx();
    return ctx ? startInventory(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function getInventoryAction(input: { inventoryId: Id }) {
  return guardAction('movement.getInventory', async () => {
    const ctx = await currentCtx();
    return ctx ? getInventory(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function saveInventoryCountsAction(input: { inventoryId: Id; counts: InventoryCountInput[] }) {
  return guardAction('movement.saveInventoryCounts', async () => {
    const ctx = await currentCtx();
    return ctx ? saveInventoryCounts(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function finishInventoryAction(input: { inventoryId: Id; blanks: InventoryBlanks }) {
  return guardAction('movement.finishInventory', async () => {
    const ctx = await currentCtx();
    return ctx ? finishInventory(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function cancelInventoryAction(input: { inventoryId: Id; reason: string }) {
  return guardAction('movement.cancelInventory', async () => {
    const ctx = await currentCtx();
    return ctx ? cancelInventory(ctx, input) : err('UNAUTHENTICATED');
  });
}
