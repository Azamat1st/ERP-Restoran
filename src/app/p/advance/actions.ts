'use server';

import { confirmAdvanceReceived, returnAdvanceRemainder } from '@/domain/payables';
import { guardAction } from '@/ui/kit/guard-action';
import { purchaserAccess } from '../access';

// Server actions «Ежедневного отчёта» закупщика: зовут команды подотчёта; права и состояние проверяет домен.
// currentCtx без продления cookie (`purchaserAccess`): страница не должна перерисоваться посреди действия.

export async function receiveAdvanceAction(input: { advanceId: string }) {
  return guardAction('advances.receive', async () => {
    const access = await purchaserAccess();
    return access.ok ? confirmAdvanceReceived(access.data, input) : access;
  });
}

/** Сумма больше нуля — «Вернуть остаток»; ноль — «Отчитаться» (остаток уже возвращён). */
export async function returnAdvanceAction(input: { idempotencyKey: string; advanceId: string; amount: number }) {
  return guardAction('advances.return', async () => {
    const access = await purchaserAccess();
    return access.ok ? returnAdvanceRemainder(access.data, input) : access;
  });
}
