'use server';

import { revalidatePath } from 'next/cache';
import { importOfficialPay, resolveOfficialRow } from '@/domain/payroll';
import { err } from '@/domain/platform/result';
import type { Result } from '@/domain/platform/types';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

/** `currentCtx`, а не `actionCtx`: страница перерисовывается без сброса формы (CLAUDE.md). */
function run<T>(name: string, fn: (ctx: NonNullable<Awaited<ReturnType<typeof currentCtx>>>) => Promise<Result<T>>) {
  return guardAction(name, async () => {
    const ctx = await currentCtx();
    if (!ctx) return err('UNAUTHENTICATED');
    const result = await fn(ctx);
    if (result.ok) { revalidatePath('/ip/payroll'); revalidatePath('/a/payroll'); }
    return result;
  });
}

/** Загрузка файла 1С: файл приходит формой вместе с ИП и месяцем. */
export async function importOfficialAction(form: FormData) {
  return run('payroll.official.import', async (ctx) => {
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return err('VALIDATION', 'errors.validation', { fields: { file: 'errors.field.required' } });
    return importOfficialPay(ctx, { bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name, legalEntityId: String(form.get('legalEntityId') ?? ''), month: String(form.get('month') ?? ''), confirmReplace: form.get('confirmReplace') === 'true' });
  });
}

export async function resolveOfficialRowAction(input: Parameters<typeof resolveOfficialRow>[1]) {
  return run('payroll.official.resolve', (ctx) => resolveOfficialRow(ctx, input));
}
