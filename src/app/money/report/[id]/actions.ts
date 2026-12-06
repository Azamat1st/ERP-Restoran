'use server';

import { checkDailyReport, decideShortage, requestReportEdit, requestReportFix, reviseReport } from '@/domain/cash';
import { decideClosedEdit } from '@/domain/money';
import { err } from '@/domain/platform/result';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** Решение по недостаче смены: «Списать» или «Удержать» (гл. бухгалтер, учредитель — права проверяет домен). */
export async function decideShortageAction(input: Parameters<typeof decideShortage>[1]) {
  return guardAction('cash.decideShortage', async () => {
    const ctx = await currentCtx();
    return ctx ? decideShortage(ctx, input) : err('UNAUTHENTICATED');
  });
}

/** «Проверен» (гл. бухгалтер, учредитель). */
export async function checkReportAction(input: Parameters<typeof checkDailyReport>[1]) {
  return guardAction('cash.checkReport', async () => {
    const ctx = await currentCtx();
    return ctx ? checkDailyReport(ctx, input) : err('UNAUTHENTICATED');
  });
}

/** «Попросить правку» — возврат отчёта управляющему. */
export async function requestFixAction(input: Parameters<typeof requestReportFix>[1]) {
  return guardAction('cash.requestFix', async () => {
    const ctx = await currentCtx();
    return ctx ? requestReportFix(ctx, input) : err('UNAUTHENTICATED');
  });
}

/** Просьба править закрытый отчёт — учредителю. */
export async function requestEditAction(input: Parameters<typeof requestReportEdit>[1]) {
  return guardAction('cash.requestEdit', async () => {
    const ctx = await currentCtx();
    return ctx ? requestReportEdit(ctx, input) : err('UNAUTHENTICATED');
  });
}

/** «Разрешить / Отказать» по просьбе о закрытом отчёте (только учредитель — проверяет домен). */
export async function decideEditAction(input: Parameters<typeof decideClosedEdit>[1]) {
  return guardAction('cash.decideClosedEdit', async () => {
    const ctx = await currentCtx();
    return ctx ? decideClosedEdit(ctx, input) : err('UNAUTHENTICATED');
  });
}

/** Правка сданной смены новой ревизией с причиной. */
export async function reviseAction(input: Parameters<typeof reviseReport>[1]) {
  return guardAction('cash.reviseReport', async () => {
    const ctx = await currentCtx();
    return ctx ? reviseReport(ctx, input) : err('UNAUTHENTICATED');
  });
}
