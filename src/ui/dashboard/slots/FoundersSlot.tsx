import type { Ctx } from '@/domain/platform/types';

/**
 * Слот блоков учредителей на «Обзоре сети» (M-88, M-90): выручка, ФОТ %, наличные, деньги на счетах, долги, «Где деньги».
 * Таски 29 и 30 заменяют тело этого файла (и берут «Выручку вчера» в чёрную карточку через `getFoundersDashboard`); разметку «Обзора» править не нужно.
 */
export async function FoundersSlot({ ctx }: { ctx: Ctx }) {
  void ctx;
  return null;
}
