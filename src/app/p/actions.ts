'use server';

import { revalidatePath } from 'next/cache';
import { createProduct, createSupplier, setMinStock } from '@/domain/catalog';
import type { BaseUnit, Id } from '@/domain/platform/types';
import { err } from '@/domain/platform/result';
import { cancelPurchase, checkPurchase, closeTaskRemainder, correctPurchase, releaseTask, shareText, takeTask, type PurchaseInput } from '@/domain/purchasing';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';
import { purchaserAccess } from './access';

// Server actions экранов закупщика: только зовут команды домена и возвращают их Result.

export async function takeTaskAction(taskId: Id) {
  return guardAction('purchasing.takeTask', async () => {
    const access = await purchaserAccess();
    if (!access.ok) return access;
    const result = await takeTask(access.data, { taskId });
    if (result.ok) revalidatePath('/p');
    return result;
  });
}

export async function releaseTaskAction(taskId: Id) {
  return guardAction('purchasing.releaseTask', async () => {
    const access = await purchaserAccess();
    if (!access.ok) return access;
    const result = await releaseTask(access.data, { taskId });
    if (result.ok) revalidatePath('/p');
    return result;
  });
}

/** «Не докупать» (R30): остаток задачи закрывается с причиной; права и проверки — в команде. */
export async function closeTaskRemainderAction(input: { taskId: Id; reason: string }) {
  return guardAction('purchasing.closeTaskRemainder', async () => {
    const access = await purchaserAccess();
    if (!access.ok) return access;
    const result = await closeTaskRemainder(access.data, input);
    if (result.ok) revalidatePath('/p');
    return result;
  });
}

/** Проверка до сохранения: предупреждения и дубль (только сервер). Фото — временные id, их наличие не проверяется. */
export async function checkPurchaseAction(input: PurchaseInput) {
  return guardAction('purchasing.check', async () => {
    const access = await purchaserAccess();
    if (!access.ok) return access;
    return checkPurchase(access.data, input);
  });
}

export async function shareTextAction(documentId: Id) {
  return guardAction('purchasing.shareText', async () => {
    const access = await purchaserAccess();
    if (!access.ok) return access;
    return shareText(access.data, { documentId });
  });
}

/** «+ Новый поставщик» из формы закупки: появляется с пометкой «проверить» (§6). */
export async function quickAddSupplierAction(input: { idempotencyKey: string; name: string }) {
  return guardAction('purchasing.quickAddSupplier', async () => {
    const access = await purchaserAccess();
    if (!access.ok) return access;
    return createSupplier(access.data, { idempotencyKey: input.idempotencyKey, name: input.name });
  });
}

/** «+ Новый товар»: быстрое добавление с пометкой «проверить» — остальное заполнит админ. */
export async function quickAddProductAction(input: { idempotencyKey: string; name: string; baseUnit: BaseUnit }) {
  return guardAction('purchasing.quickAddProduct', async () => {
    const access = await purchaserAccess();
    if (!access.ok) return access;
    return createProduct(access.data, { idempotencyKey: input.idempotencyKey, name: input.name, group: null, baseUnit: input.baseUnit,
      packUnits: [], isMeat: false, hasPieces: false, supplyLocationId: null });
  });
}

/** Минимальный остаток склада или цеха (история 76: задаёт закупщик); null — снять. */
export async function setMinStockAction(input: { productId: Id; locationId: Id; minQty: number | null }) {
  return guardAction('purchasing.setMinStock', async () => {
    const access = await purchaserAccess();
    if (!access.ok) return access;
    const result = await setMinStock(access.data, input);
    if (result.ok) revalidatePath('/p/stock');
    return result;
  });
}

/** «Исправить» своей закупки до приёмки: новая версия, прежняя — в «Истории» (§7). */
export async function correctPurchaseAction(input: { documentId: Id; purchase: PurchaseInput; reason: string | null }) {
  return guardAction('purchasing.correct', async () => {
    const access = await purchaserAccess();
    if (!access.ok) return access;
    const result = await correctPurchase(access.data, input);
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}

/** «Отменить» до приёмки: автор или админ (§7) — права проверяет команда, поэтому сессия любой роли. */
export async function cancelPurchaseAction(input: { documentId: Id; reason: string }) {
  return guardAction('purchasing.cancel', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await cancelPurchase(ctx, input);
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}
