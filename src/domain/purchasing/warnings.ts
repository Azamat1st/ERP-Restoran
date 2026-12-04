// Проверки закупки (§8) — одна чистая функция: браузер без сети и сервер при сохранении.
// Импортирует только чистые модули: работает в браузере на кэше bootstrap.
import { toBaseQty } from '@/domain/catalog/units';
import type { Product } from '@/domain/catalog/types';
import type { Money, Qty } from '@/domain/platform/types';
import { BLOCK, type PriceRef, type PurchaseInput, type PurchaseLineInput, type PurchaseWarnings, type WarningRefs } from './types';

type LineWarning = PurchaseWarnings['lines'][number];
const pct1 = (ratio: number) => Math.round((ratio - 1) * 1000) / 10;

/** Количество строки в базовой единице; неизвестная упаковка — как введено (zod команды её отклонит). */
export function lineBaseQty(product: Product | undefined, line: Pick<PurchaseLineInput, 'qty' | 'unit'>): Qty {
  if (!product) return line.qty;
  try {
    return toBaseQty(product, { qty: line.qty, unit: line.unit ?? null });
  } catch {
    return line.qty;
  }
}

/** Сумма строки в копейках: количество в базовой единице × цена за базовую единицу. */
export const lineSum = (baseQty: Qty, price: Money | null): Money => (price === null ? 0 : Math.round(baseQty * price));

function priceGrowth(price: Money, ref: PriceRef | undefined, product: Product, t: WarningRefs['thresholds']): LineWarning['priceGrowth'] {
  if (!ref) return undefined;
  const p = (product.isMeat ? t.priceGrowthMeatPct : t.priceGrowthGoodsPct) / 100;
  const overLast = ref.lastPrice !== null && ref.lastPrice > 0 && price > ref.lastPrice * (1 + p);
  const overAvg = ref.avgPrice !== null && ref.avgPrice > 0 && price > ref.avgPrice * (1 + p);
  if (!overLast && !overAvg) return undefined;
  const base = overLast ? ref.lastPrice! : ref.avgPrice!;
  return { lastPrice: ref.lastPrice, lastDate: ref.lastDate, avgPrice: ref.avgPrice, pct: pct1(price / base) };
}

function priceSanity(price: Money, ref: PriceRef | undefined, factor: number): LineWarning['priceSanity'] {
  const usual = ref?.avgPrice ?? ref?.lastPrice ?? null;
  if (usual === null || usual <= 0) return undefined;
  return price >= usual * factor || price <= usual / factor ? { usualPrice: usual } : undefined;
}

function overTask(baseQty: Qty, line: PurchaseLineInput, ref: WarningRefs): LineWarning['overTask'] {
  const tasks = (line.taskIds ?? []).map((id) => ref.tasks[id]).filter(Boolean);
  if (tasks.length === 0) return undefined;
  const remaining = Math.round(tasks.reduce((s, t) => s + Math.max(0, t.qty - t.purchasedQty), 0) * 1000) / 1000;
  if (remaining <= 0 || baseQty <= remaining * (1 + ref.thresholds.overTaskPct / 100)) return undefined;
  return { taskQty: remaining, pct: pct1(baseQty / remaining) };
}

function checkLine(line: PurchaseLineInput, index: number, ref: WarningRefs): { warning: LineWarning; sum: Money; blocking: string[] } {
  const product = ref.products[line.productId];
  const baseQty = lineBaseQty(product, line);
  const warning: LineWarning = { index };
  const blocking: string[] = [];
  const price = line.pricePerUnit;
  if (price !== null && price !== undefined && product) {
    const growth = priceGrowth(price, ref.priceRefs[line.productId], product, ref.thresholds);
    if (growth) warning.priceGrowth = growth;
    const sanity = priceSanity(price, ref.priceRefs[line.productId], ref.thresholds.priceSanityFactor);
    if (sanity) {
      warning.priceSanity = sanity;
      if (!line.priceConfirmed) blocking.push(BLOCK.priceConfirm);
    }
  }
  const over = overTask(baseQty, line, ref);
  if (over) {
    warning.overTask = over;
    if (!line.overTaskReason?.trim()) blocking.push(BLOCK.overTaskReason);
  }
  return { warning, sum: lineSum(baseQty, price ?? null), blocking };
}

/** Рост и сомнительность цены, итого по чеку, сверх задачи; blocking — ключи того, что мешает сохранить. Дубль ищет только сервер. */
export function computePurchaseWarnings(input: PurchaseInput, ref: WarningRefs): PurchaseWarnings {
  const checked = input.lines.map((line, i) => checkLine(line, i, ref));
  const lines = checked.map((c) => c.warning).filter((w) => w.priceGrowth || w.priceSanity || w.overTask);
  const blocking = new Set(checked.flatMap((c) => c.blocking));
  const result: PurchaseWarnings = { lines, blocking: [] };
  if (input.kind === 'self' && !input.noReceipt && input.receiptTotal !== null) {
    const linesSum = checked.reduce((s, c) => s + c.sum, 0);
    const diff = input.receiptTotal - linesSum;
    const matches = Math.abs(diff) <= ref.thresholds.receiptTotalTolerancePerLine * input.lines.length;
    result.total = { linesSum, receiptTotal: input.receiptTotal, diff, matches };
    if (!matches && !input.totalMismatchReason?.trim()) blocking.add(BLOCK.totalReason);
  }
  result.blocking = [...blocking];
  return result;
}
