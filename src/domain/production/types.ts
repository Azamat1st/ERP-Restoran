// Типы и чистые расчёты модуля production (часть A1, решения 4.3–4.8). Только типы и арифметика: безопасно для браузера.
import type { Id, IsoDateTime, Money, Qty } from '@/domain/platform/types';

export const CUTTING_PARTS_MAX = 50;
const PCT_SCALE = 100;
const QTY_SCALE = 1000;
const round2 = (v: number) => Math.round(v * PCT_SCALE) / PCT_SCALE;
const round3 = (v: number) => Math.round(v * QTY_SCALE) / QTY_SCALE;

/** Партия сырья мясного цеха: строка принятой приёмки; receiptId = null — «без партии» (начальный остаток, излишек). */
export type OpenBatch = {
  receiptId: Id | null; receiptNumber: number | null; receivedAt: IsoDateTime | null; supplierName: string | null;
  productId: Id; productName: string;
  /** null — на точке идёт подсчёт: учёт не раскрывается. */
  remainingQty: Qty | null;
  /** Цена за кг — только ролям с деньгами товара (seesMoney). */
  unitCost?: Money | null;
};

export type CuttingPartInput = { productId: Id; qty: number };
export type CuttingInput = { idempotencyKey: string; clientCreatedAt: IsoDateTime; receiptId: Id | null; rawProductId: Id; rawQty: number;
  parts: CuttingPartInput[]; overdraftConfirmed: boolean };

/** Отход и отклонение от нормы (решение 4.6). normWastePct = null — у частей сырья нет норм: отклонения и тревоги нет. */
export type CuttingFigures = { partsQty: Qty; wasteQty: Qty; wastePct: number; normWastePct: number | null; deviation: number | null };

/** Снимок в событии `created` разделки: нормы на момент записи; позднее изменение норм прошлое не переписывает. */
export type CuttingSnapshot = CuttingFigures & { rawProductId: Id; rawQty: Qty; rawPrice: Money | null;
  parts: { productId: Id; normPct: number | null }[] };

export type CuttingPartView = { productId: Id; productName: string; qty: Qty; factPct: number; normPct: number | null; unitCost?: Money | null };
/** Сводка карточки разделки; денежные поля — только при seesMoney. */
export type CuttingSummary = CuttingFigures & { kind: 'cutting'; receiptId: Id | null; receiptNumber: number | null;
  rawProductId: Id; rawProductName: string; rawQty: Qty; parts: CuttingPartView[]; tolerancePct: number; overTolerance: boolean;
  rawUnitCost?: Money | null; wasteValue?: Money | null };
export type ProductionSummary = CuttingSummary;

/**
 * Отход = взяли − Σ частей; % отхода — от взятого; норма отхода = 100 − Σ норм выхода активных частей сырья;
 * отклонение = % отхода − норма, в п. п. Один расчёт для экрана (живая сводка) и для команды (снимок, тревога).
 */
export function cuttingFigures(rawQty: number, partQtys: readonly number[], normYields: readonly number[]): CuttingFigures {
  const partsQty = round3(partQtys.reduce((s, q) => s + q, 0));
  const wasteQty = round3(rawQty - partsQty);
  const wastePct = rawQty > 0 ? round2((wasteQty / rawQty) * PCT_SCALE) : 0;
  const normWastePct = normYields.length > 0 ? round2(PCT_SCALE - normYields.reduce((s, y) => s + y, 0)) : null;
  return { partsQty, wasteQty, wastePct, normWastePct, deviation: normWastePct === null ? null : round2(wastePct - normWastePct) };
}

/** Доля части от взятого сырья, %. */
export const factPctOf = (qty: number, rawQty: number): number => (rawQty > 0 ? round2((qty / rawQty) * PCT_SCALE) : 0);

/** Цена части за кг (В3, по весу): стоимость взятого сырья делится на вес всех частей; нет цены сырья — пусто. */
export function partUnitCost(rawQty: number, rawPrice: Money | null, partsQty: number): Money | null {
  if (rawPrice === null || partsQty <= 0) return null;
  return Math.round((rawQty * rawPrice) / partsQty);
}

/** Стоимость отхода — для сведения: в остаток не входит, она уже в цене частей. */
export const wasteValueOf = (wasteQty: number, rawPrice: Money | null): Money | null => (rawPrice === null ? null : Math.round(wasteQty * rawPrice));
