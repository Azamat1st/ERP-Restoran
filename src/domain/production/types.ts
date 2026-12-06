// Типы и чистые расчёты модуля production (часть A1, решения 4.3–4.8). Только типы и арифметика: безопасно для браузера.
import type { BaseUnit, Id, IsoDateTime, Money, Qty } from '@/domain/platform/types';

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
  parts: { productId: Id; normPct: number | null }[];
  /** Допуск отхода на момент записи; у записей до третьего круга его нет — карточка берёт настройки. */
  tolerancePct?: number };

export type CuttingPartView = { productId: Id; productName: string; qty: Qty; factPct: number; normPct: number | null; unitCost?: Money | null };
/** Сводка карточки разделки; денежные поля — только при seesMoney. */
export type CuttingSummary = CuttingFigures & { kind: 'cutting'; receiptId: Id | null; receiptNumber: number | null;
  rawProductId: Id; rawProductName: string; rawQty: Qty; parts: CuttingPartView[]; tolerancePct: number; overTolerance: boolean;
  rawUnitCost?: Money | null; wasteValue?: Money | null };
export type ProductionSummary = CuttingSummary | ProductionRunSummary;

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

type PartShift = { index: number; shift: number; miss: number };

/**
 * Цены частей за кг (В3, по весу): стоимость взятого сырья делится на вес всех частей и округляется до копейки; остаток
 * округления ложится на одну часть — ту, где Σ(вес × цена) частей ближе к стоимости сырья (при равенстве — со сдвигом цены
 * меньше). Цена — целые копейки за кг, поэтому расхождение не больше половины веса самой лёгкой части в копейках.
 * Нет цены сырья — пусто у всех.
 */
export function partUnitCosts(rawQty: number, rawPrice: Money | null, partQtys: readonly number[]): (Money | null)[] {
  const milli = partQtys.map((q) => Math.round(q * QTY_SCALE));
  const total = milli.reduce((s, q) => s + q, 0);
  if (rawPrice === null || total <= 0) return partQtys.map(() => null);
  const rawValue = Math.round(rawQty * QTY_SCALE) * rawPrice; // тысячные кг × копейки
  const base = Math.round(rawValue / total);
  const rest = rawValue - base * total;
  const best = milli.reduce<PartShift | null>((acc, q, index) => {
    const shift = q > 0 ? Math.round(rest / q) : 0;
    if (q <= 0 || base + shift < 0) return acc;
    const miss = Math.round(Math.abs(rest - shift * q) / QTY_SCALE); // в копейках
    const better = !acc || miss < acc.miss || (miss === acc.miss && Math.abs(shift) < Math.abs(acc.shift));
    return better ? { index, shift, miss } : acc;
  }, null);
  return milli.map((_, i) => (best && i === best.index ? base + best.shift : base));
}

/** Стоимость отхода — для сведения: в остаток не входит, она уже в цене частей. */
export const wasteValueOf = (wasteQty: number, rawPrice: Money | null): Money | null => (rawPrice === null ? null : Math.round(wasteQty * rawPrice));

export const RECIPE_LINES_MAX = 50;
/** unit — пусто или базовая единица товара, либо имя его упаковки («мешок»): команда переводит в базовую (toBaseQty). */
export type RecipeLineInput = { productId: Id; qty: number; unit?: string | null };
/** Рецепт: выход и состав сырья хранятся в базовой единице товара; ввод — в базовой или в упаковке (outputUnit, unit строки). Без id — новый. */
export type RecipeInput = { idempotencyKey: string; id?: Id | null; productId: Id; outputQty: number; outputUnit?: string | null; lines: RecipeLineInput[];
  note?: string | null };
export type RecipeLineView = { productId: Id; productName: string; unit: BaseUnit; qty: Qty };
/** estUnitCost — «по рецепту сейчас»: Σ(строка × цена оценки) / выход; только ролям с деньгами товара, null — у сырья нет цены. */
export type RecipeView = { id: Id; productId: Id; productName: string; unit: BaseUnit; outputQty: Qty; note: string | null; isActive: boolean;
  lines: RecipeLineView[]; updatedAt: IsoDateTime; estUnitCost?: Money | null };

/** Выпуск по рецепту: форма подставляет норму (строки рецепта × сделано / выход), человек правит факт до записи. */
export type ProductionInput = { idempotencyKey: string; clientCreatedAt: IsoDateTime; recipeId: Id; outputQty: number; outputUnit?: string | null;
  consumption: RecipeLineInput[]; workerId?: Id | null; overdraftConfirmed: boolean };
/** Снимок в событии `created` выпуска: рецепт, норма на сделанное количество и признак неполной себестоимости. */
export type ProductionSnapshot = { recipeId: Id; recipeOutputQty: Qty; outputQty: Qty; norm: { productId: Id; qty: Qty }[]; costIncomplete: boolean };
export type ProductionLineView = { productId: Id; productName: string; unit: BaseUnit; qty: Qty; normQty: Qty | null; unitCost?: Money | null };
/** Сводка карточки выпуска; деньги (себестоимость, «нет цены у …») — только при seesMoney. */
export type ProductionRunSummary = { kind: 'production'; recipeId: Id; productId: Id; productName: string; unit: BaseUnit; outputQty: Qty;
  workerName: string | null; lines: ProductionLineView[]; costIncomplete: boolean; unitCost?: Money | null; totalCost?: Money | null;
  missingPrice?: string[] };

/** Норма расхода на сделанное количество: строка рецепта × сделано / выход по рецепту, до 3 знаков. */
export const normQtyOf = (lineQty: number, outputQty: number, recipeOutputQty: number): Qty =>
  recipeOutputQty > 0 ? round3((lineQty * outputQty) / recipeOutputQty) : 0;
