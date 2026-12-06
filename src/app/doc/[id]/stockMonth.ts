// Разрешение правки закрытого месяца для карточки и её действий (решения 6.6–6.7 части A1): всё берётся из `getStockEditState`.
import { getStockEditState, type StockEditState } from '@/domain/movement';
import type { Ctx, Id, Result } from '@/domain/platform/types';

/** `locked` — месяц документа закрыт, а утверждённой просьбы нет: карточка вместо «Исправить» / «Отменить» показывает полосу с просьбой. */
export type StockEditView = { state: Result<StockEditState>; locked: boolean };

/** Состояние правки закрытого месяца для карточки документа; ошибка чтения кнопок не прячет — отказ всё равно даст домен. */
export async function stockEditView(ctx: Ctx, documentId: Id): Promise<StockEditView> {
  const state = await getStockEditState(ctx, { documentId });
  return { state, locked: state.ok && state.data.closed && state.data.permit?.state !== 'approved' };
}

/** Id утверждённой просьбы по документу закрытого месяца — `closedEditId` правки или отмены; нет разрешения — `null` (домен сам откажет). */
export async function approvedStockEdit(ctx: Ctx, documentId: Id): Promise<Id | null> {
  const state = await getStockEditState(ctx, { documentId });
  return state.ok && state.data.closed && state.data.permit?.state === 'approved' ? state.data.permit.requestId : null;
}
