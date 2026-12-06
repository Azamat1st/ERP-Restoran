// Тревога cutting_over_waste (решение 4.7): отход разделки выше нормы сверх допуска. Лёгкий файл — его зовёт и «Отменить запись» (movement).
import { autoClose, raise, type AlertFieldDef } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Qty } from '@/domain/platform/types';

export const CUTTING_ALERT_PREFIX = 'cutting_over_waste:';
const field = (key: string, format: AlertFieldDef['format'], extra: Partial<AlertFieldDef> = {}): AlertFieldDef =>
  ({ key, labelKey: `production.alert.field.${key}`, format, ...extra });

/** Каждое поле data объявлено: стоимость отхода — деньги товара, её режет seesMoney. */
export const CUTTING_ALERT_FIELDS: AlertFieldDef[] = [field('rawProduct', 'text'), field('rawQty', 'qty', { unitKey: 'unit' }),
  field('wastePct', 'percent'), field('normWastePct', 'percent'), field('deviation', 'percent'), field('wasteValue', 'money', { moneyKind: 'goods' })];

export type CuttingAlertData = { documentId: Id; locationId: Id; rawProduct: string; rawQty: Qty; wastePct: number; normWastePct: number;
  deviation: number; wasteValue: Money | null };

/** В транзакции разделки: ключ — документ, ответственный — автор. */
export async function raiseCuttingAlert(tx: Tx, ctx: Ctx, a: CuttingAlertData): Promise<void> {
  await raise(tx, { type: 'cutting_over_waste', dedupeKey: `${CUTTING_ALERT_PREFIX}${a.documentId}`, at: ctx.now, locationId: a.locationId,
    documentId: a.documentId, responsibleUserId: ctx.actor.userId,
    data: { rawProduct: a.rawProduct, rawQty: a.rawQty, unit: 'kg', wastePct: a.wastePct, normWastePct: a.normWastePct, deviation: a.deviation,
      wasteValue: a.wasteValue } });
}

/** Отмена разделки закрывает её тревогу сама. */
export async function closeCuttingAlert(tx: Tx, ctx: Ctx, documentId: Id): Promise<void> {
  await autoClose(tx, { dedupeKey: `${CUTTING_ALERT_PREFIX}${documentId}`, reasonKey: 'production.alert.cancelled', at: ctx.now });
}
