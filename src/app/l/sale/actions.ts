'use server';

import { revalidatePath } from 'next/cache';
import { approvedStockEdit } from '@/app/doc/[id]/stockMonth';
import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { acceptSale, type AcceptSaleInput, cancelSale, correctSale, type CorrectSaleInput, createSale, type CreateSaleInput } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Server actions отгрузки покупателю (решение 19 части A2B): права, точка, цены, перерасход и закрытый месяц — в домене `sales`.
// Сессию только читают (`currentCtx`): продление cookie перерисовало бы форму посреди ввода.

export async function createSaleAction(input: CreateSaleInput) {
  return guardAction('sales.createSale', async () => {
    const ctx = await currentCtx();
    return ctx ? createSale(ctx, input) : err('UNAUTHENTICATED');
  });
}

export async function acceptSaleAction(input: AcceptSaleInput) {
  return guardAction('sales.acceptSale', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await acceptSale(ctx, input);
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}

/** Отмена из карточки: до приёмки — точка-источник, после — учредитель; закрытый месяц — `closedEditId` утверждённой просьбы. */
export async function cancelSaleAction(input: { documentId: Id; reason: string }) {
  return guardAction('sales.cancelSale', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await cancelSale(ctx, { ...input, closedEditId: await approvedStockEdit(ctx, input.documentId) });
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}

/** «Исправить» после приёмки (учредитель, гл. бухгалтер): закрытый месяц — `closedEditId` утверждённой просьбы, как у отмены. */
export async function correctSaleAction(input: Omit<CorrectSaleInput, 'closedEditId'>) {
  return guardAction('sales.correctSale', async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await correctSale(ctx, { ...input, closedEditId: await approvedStockEdit(ctx, input.documentId) });
    if (result.ok) revalidatePath(`/doc/${input.documentId}`);
    return result;
  });
}
