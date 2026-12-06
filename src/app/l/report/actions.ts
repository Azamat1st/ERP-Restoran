'use server';

import { confirmAdvancePin, countShiftClose, markShiftNotWorked, openShift, reviseDayTotal, saveShiftDraft, submitDayTotal, submitShift } from '@/domain/cash';
import { err } from '@/domain/platform/result';
import type { Ctx, Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Многошаговая форма: currentCtx, а не actionCtx — смена cookie в action перерисовала бы страницу и сбросила шаги.
const run = <T>(name: string, fn: (ctx: Ctx) => Promise<Result<T>>) => guardAction(name, async () => {
  const ctx = await currentCtx();
  return ctx ? fn(ctx) : err('UNAUTHENTICATED');
});

export async function openShiftAction(input: Parameters<typeof openShift>[1]) { return run('cash.openShift', (ctx) => openShift(ctx, input)); }
export async function markNotWorkedAction(input: Parameters<typeof markShiftNotWorked>[1]) { return run('cash.markNotWorked', (ctx) => markShiftNotWorked(ctx, input)); }
export async function saveDraftAction(input: Parameters<typeof saveShiftDraft>[1]) { return run('cash.saveDraft', (ctx) => saveShiftDraft(ctx, input)); }
export async function confirmAdvanceAction(input: Parameters<typeof confirmAdvancePin>[1]) { return run('cash.confirmAdvance', (ctx) => confirmAdvancePin(ctx, input)); }
export async function countCloseAction(input: Parameters<typeof countShiftClose>[1]) { return run('cash.countClose', (ctx) => countShiftClose(ctx, input)); }
export async function submitShiftAction(input: Parameters<typeof submitShift>[1]) { return run('cash.submitShift', (ctx) => submitShift(ctx, input)); }
/** Итог дня Маркета без ККТ (R17): две суммы и «Исправить итог» — правка той же смены новой ревизией с причиной. */
export async function submitDayTotalAction(input: Parameters<typeof submitDayTotal>[1]) { return run('cash.submitDayTotal', (ctx) => submitDayTotal(ctx, input)); }
export async function reviseDayTotalAction(input: Parameters<typeof reviseDayTotal>[1]) { return run('cash.reviseDayTotal', (ctx) => reviseDayTotal(ctx, input)); }
