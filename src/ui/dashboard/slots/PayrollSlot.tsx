import type { Ctx } from '@/domain/platform/types';

/**
 * Слот «Зарплатный проект» на «Обзоре сети» (M-98): широкая плитка «Осталось выдать … за <месяц>» → `/a/payroll?month=`.
 * Таск 12 (зарплатная ведомость) заменяет тело этого файла; «Обзор» и его разметку править не нужно. В 4 итога не входит.
 */
export async function PayrollSlot({ ctx }: { ctx: Ctx }) {
  void ctx;
  return null;
}
