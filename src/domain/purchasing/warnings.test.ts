import { describe, expect, it } from 'vitest';
import type { Product } from '@/domain/catalog/types';
import { DEFAULT_THRESHOLDS } from '@/domain/platform/defaults';
import type { PriceRef, PurchaseInput, PurchaseLineInput, TaskRow } from './types';
import { computePurchaseWarnings } from './warnings';

// Ожидаемые числа посчитаны вручную по таблице §8 (пороги §16 по умолчанию: товар 3%/30 дн, мясо 1%/7 дн, ×10, 1 ₽ на строку, 10% сверх задачи).
const product = (id: string, over: Partial<Product> = {}): Product => ({ id, name: id, group: null, baseUnit: 'kg', packUnits: [],
  isMeat: false, hasPieces: false, supplyLocationId: null, isActive: true, needsReview: false, ...over });
const products = { rice: product('rice', { packUnits: [{ name: 'мешок', factor: 25 }] }), lamb: product('lamb', { isMeat: true }) };
const task = (id: string, qty: number, purchasedQty: number): TaskRow => ({ id, productId: 'rice', productName: 'rice', qty, purchasedQty, shortQty: 0, waivedQty: 0, leftQty: Math.max(0, qty - purchasedQty),
  toLocationId: 'loc', toLocationName: 'loc', origin: 'request', requestNumber: 1, urgent: false, urgentReason: null, status: 'open',
  takenBy: null, createdAt: '2026-12-01T00:00:00Z' });
const tasks = { t1: task('t1', 40, 10), t2: task('t2', 5, 0) };
const ref = (r: Partial<PriceRef>): PriceRef => ({ lastPrice: null, lastDate: null, avgPrice: null, ...r });

function run(lines: PurchaseLineInput[], refs: Record<string, PriceRef>, over: Partial<PurchaseInput> = {}) {
  const input: PurchaseInput = { idempotencyKey: 'k', kind: 'self', supplierId: 's', toLocationId: 'loc', invoiceNumber: null, noReceipt: false,
    receiptTotal: null, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, lines, photos: [], clientCreatedAt: '2026-12-04T07:00:00Z', ...over };
  return computePurchaseWarnings(input, { priceRefs: refs, products, tasks, thresholds: DEFAULT_THRESHOLDS });
}
const line = (productId: string, qty: number, price: number | null, over: Partial<PurchaseLineInput> = {}): PurchaseLineInput =>
  ({ productId, qty, pricePerUnit: price, ...over });

describe('computePurchaseWarnings — рост цены', () => {
  it.each([
    ['товар: 535 к прошлой 520 (+2,9%) — тихо', 'rice', 53500, ref({ lastPrice: 52000 }), null],
    ['товар: 540 к прошлой 520 (+3,8%) — предупреждение', 'rice', 54000, ref({ lastPrice: 52000, lastDate: '2026-12-01' }), 3.8],
    ['товар: к прошлой 540 тихо, к средней 520 +4,8%', 'rice', 54500, ref({ lastPrice: 54000, avgPrice: 52000 }), 4.8],
    ['мясо: 1011 к прошлой 1000 (+1,1%) — предупреждение', 'lamb', 101100, ref({ lastPrice: 100000 }), 1.1],
    ['мясо: 1009 к прошлой 1000 (+0,9%) — тихо', 'lamb', 100900, ref({ lastPrice: 100000 }), null],
    ['без прошлой и средней — тихо', 'rice', 99999, ref({}), null],
  ])('%s', (_name, productId, price, priceRef, pct) => {
    const w = run([line(productId, 1, price)], { [productId]: priceRef });
    expect(w.lines[0]?.priceGrowth?.pct ?? null).toBe(pct);
  });

  it('товар 1011 к прошлой 1000 (+1,1%) — ниже порога товара 3%', () => {
    expect(run([line('rice', 1, 101100)], { rice: ref({ lastPrice: 100000 }) }).lines[0]?.priceGrowth).toBeUndefined();
  });

  it('прошлая цена и дата попадают в предупреждение', () => {
    const w = run([line('rice', 1, 54000)], { rice: ref({ lastPrice: 52000, lastDate: '2026-12-01', avgPrice: 51000 }) });
    expect(w.lines[0]).toMatchObject({ index: 0, priceGrowth: { lastPrice: 52000, lastDate: '2026-12-01', avgPrice: 51000 } });
  });
});

describe('computePurchaseWarnings — сомнительная цена', () => {
  it.each([
    ['в 10 раз выше средней 180 ₽', 180000, true],
    ['ровно в 10 раз ниже', 1800, true],
    ['чуть выше 1/10', 1801, false],
  ])('%s', (_name, price, flagged) => {
    const w = run([line('rice', 1, price)], { rice: ref({ lastPrice: 20000, avgPrice: 18000 }) });
    expect(w.lines[0]?.priceSanity ?? null).toEqual(flagged ? { usualPrice: 18000 } : null);
    expect(w.blocking.includes('purchasing.warn.priceConfirmRequired')).toBe(flagged);
  });

  it('без средней обычная — прошлая; «Цена верна» снимает запрет', () => {
    const w = run([line('rice', 1, 300000, { priceConfirmed: true })], { rice: ref({ lastPrice: 20000 }) });
    expect(w.lines[0]?.priceSanity).toEqual({ usualPrice: 20000 });
    expect(w.blocking).toEqual([]);
  });
});

describe('computePurchaseWarnings — итого по чеку', () => {
  // 2 мешка риса = 50 кг × 40 ₽ = 2 000 ₽; 1,5 кг баранины × 100 ₽ = 150 ₽; сумма 215 000 коп.; допуск 2 строки × 1 ₽ = 200 коп.
  const lines = [line('rice', 2, 4000, { unit: 'мешок' }), line('lamb', 1.5, 10000)];
  it('разница 1,50 ₽ в допуске — сходится', () => {
    expect(run(lines, {}, { receiptTotal: 215150 }).total).toEqual({ linesSum: 215000, receiptTotal: 215150, diff: 150, matches: true });
  });
  it('разница 3 ₽ — не сходится и без причины мешает', () => {
    const w = run(lines, {}, { receiptTotal: 215300 });
    expect(w.total).toEqual({ linesSum: 215000, receiptTotal: 215300, diff: 300, matches: false });
    expect(w.blocking).toEqual(['purchasing.warn.totalReasonRequired']);
  });
  it('с причиной — не мешает', () => {
    expect(run(lines, {}, { receiptTotal: 215300, totalMismatchReason: 'цена за мешок' }).blocking).toEqual([]);
  });
  it('«Без чека» и заказ поставщику итог не проверяют', () => {
    expect(run(lines, {}, { noReceipt: true, receiptTotal: null }).total).toBeUndefined();
    expect(run(lines, {}, { kind: 'supplier_order', receiptTotal: null }).total).toBeUndefined();
  });
});

describe('computePurchaseWarnings — больше задачи', () => {
  it('остаток задачи 30 кг: 33 кг (110%) — можно', () => {
    expect(run([line('rice', 33, 4000, { taskIds: ['t1'] })], {}).lines[0]?.overTask).toBeUndefined();
  });
  it('34 кг — на 13,3% больше, без причины нельзя', () => {
    const w = run([line('rice', 34, 4000, { taskIds: ['t1'] })], {});
    expect(w.lines[0]?.overTask).toEqual({ taskQty: 30, pct: 13.3 });
    expect(w.blocking).toEqual(['purchasing.warn.overTaskReasonRequired']);
  });
  it('остатки нескольких задач складываются; причина снимает запрет', () => {
    expect(run([line('rice', 38, 4000, { taskIds: ['t1', 't2'] })], {}).lines[0]?.overTask).toBeUndefined();
    expect(run([line('rice', 2, 4000, { unit: 'мешок', taskIds: ['t1'], overTaskReason: 'мешками' })], {}).blocking).toEqual([]);
  });
});
