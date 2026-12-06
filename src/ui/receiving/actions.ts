'use server';

import { err } from '@/domain/platform/result';
import type { Id } from '@/domain/platform/types';
import { type ReasonLineInput, setDiscrepancyReasons } from '@/domain/receiving';
import { currentCtx } from '@/ui/identity/server';
import { guardAction } from '@/ui/kit/guard-action';

// Причины расхождения (R31) — и на итоге приёмки, и на карточке документа. Права, слепоту и допуск проверяет домен.
// Сессию только читаем: обновление cookie перерисовало бы экран итога посреди выбора.

export async function setDiscrepancyReasonsAction(input: { discrepancyId: Id; lines: ReasonLineInput[]; comment: string | null }) {
  return guardAction('receiving.setDiscrepancyReasons', async () => {
    const ctx = await currentCtx();
    return ctx ? setDiscrepancyReasons(ctx, input) : err('UNAUTHENTICATED');
  });
}
