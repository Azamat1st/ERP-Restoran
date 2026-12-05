// Цена оценки (§9) у каждого потребителя — на нескольких товарах с разными ценами (таск 12, слепая приёмка G4):
// фрагмент valuationPriceSql не должен брать среднюю по чужим товарам, как бы ни назывались алиасы внешнего запроса.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument } from '@/domain/ledger';
import { ship, writeOff } from '@/domain/movement';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { getValuationPrice } from '@/domain/purchasing/prices';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World, deactivateRestWorker } from '@/testkit';
import { getAdminDashboard, runReport } from './index';
import { summarizePlusesMinuses } from './plusesMinuses';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z'); // 4 декабря, 12:40 в Ташкенте
const LATER = new Date('2026-12-04T08:40:00Z');
const DAY = { from: '2026-12-04', to: '2026-12-04' };
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
// Закупки на склад (цены в минимальных единицах за кг / л / шт): рис 10 × 95 000, молоко 20 × 11 000, вода 30 × 2 000.
// Средняя по всем закупкам (ошибка «чужой товар») была бы 1 230 000 / 60 = 20 500 — ни одна из цен ниже.
const PRICE = { rice: 95_000, milk: 11_000, water: 2_000 };

async function buy(product: Id, qty: number, price: number): Promise<Id> {
  return data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: qty * price, totalMismatchReason: null,
    deliveryDate: null, deliveryNote: null, lines: [{ productId: product, qty, unit: null, pricePerUnit: price, priceConfirmed: true }],
    photos: [{ fileId: await fakePhoto(w.ctx.purchaser), role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
}

async function receiveAll(ctx: Ctx, documentId: Id) {
  const sheet = data(await getBlindSheet(ctx, { documentId }));
  const qty: Record<Id, number> = { [w.products.rice]: 2, [w.products.milk]: 3 };
  data(await confirmReceipt(ctx, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: ctx.now.toISOString(),
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: qty[l.productId] })) }));
}

/** День сети: склад отгружает ресторану рис 2 и молоко 3, цех — воду 5; ресторан принимает и возвращает на склад молоко 2; склад списывает рис 1. */
async function networkDay() {
  await buy(w.products.rice, 10, PRICE.rice);
  await buy(w.products.milk, 20, PRICE.milk);
  await buy(w.products.water, 30, PRICE.water);
  w.setNow(LATER);
  const shipped = data(await ship(w.ctx.warehouse, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null,
    toLocationId: w.loc.rest1, lines: [{ productId: w.products.rice, qty: 2 }, { productId: w.products.milk, qty: 3 }], reasonCode: null,
    reasonText: 'на банкет', photoIds: [], carrier: { unsignedReason: 'грузчик ушёл' }, overdraftConfirmed: true, clientCreatedAt: LATER.toISOString() }));
  await receiveAll(w.ctx.rest1, shipped.documentId);
  await withTx((tx) => createDocument(tx, w.ctx.cex, { type: 'transfer', kind: 'by_request', status: 'in_transit', locationId: w.loc.cex,
    fromLocationId: w.loc.cex, toLocationId: w.loc.rest1, idempotencyKey: randomUUID(), lines: [{ productId: w.products.water, qty: 5 }] }));
  data(await ship(w.ctx.rest1, { idempotencyKey: randomUUID(), kind: 'return', requestId: null, toLocationId: w.loc.warehouse,
    lines: [{ productId: w.products.milk, qty: 2 }], reasonCode: 'excess', reasonText: null, photoIds: [], carrier: { text: 'водитель точки' },
    overdraftConfirmed: true, clientCreatedAt: LATER.toISOString() }));
  data(await writeOff(w.ctx.warehouse, { idempotencyKey: randomUUID(), lines: [{ productId: w.products.rice, qty: 1 }], reasonCode: 'spoiled',
    reasonText: null, photoIds: [await fakePhoto(w.ctx.warehouse, { purpose: 'damage' })], overdraftConfirmed: true, clientCreatedAt: LATER.toISOString() }));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
  await networkDay();
});

describe('цена оценки — своя у каждого товара во всех потребителях (§9)', () => {
  it('getValuationPrice: рис, молоко и вода — каждый по своим закупкам', async () => {
    const price = (productId: Id) => withTx((tx) => getValuationPrice(tx, { productId, at: LATER }));
    expect([await price(w.products.rice), await price(w.products.milk), await price(w.products.water)])
      .toEqual([PRICE.rice, PRICE.milk, PRICE.water]);
  });

  it('панель «Отгружено»: склад 2 × 95 000 + 3 × 11 000 = 223 000, цех 5 × 2 000 = 10 000, ресторан (возврат) 2 × 11 000 = 22 000', async () => {
    const d = data(await getAdminDashboard(w.ctx.admin, DAY));
    const shipped = Object.fromEntries(d.byLocation.map((l) => [l.locationId, l.shippedValue]));
    expect(shipped).toMatchObject({ [w.loc.warehouse]: 223_000, [w.loc.cex]: 10_000, [w.loc.rest1]: 22_000 });
  });

  it('панель «Принято» и отчёт received: отгрузка между точками по цене оценки своего товара', async () => {
    const d = data(await getAdminDashboard(w.ctx.admin, DAY));
    expect(d.tiles.receivedValue).toBe(223_000);
    expect(d.byLocation.find((l) => l.locationId === w.loc.rest1)?.receivedValue).toBe(223_000);
    const report = data(await runReport(w.ctx.admin, { reportId: 'received', filters: { period: DAY, location: w.loc.rest1 } }));
    expect(Object.fromEntries(report.rows.map((r) => [r.product, r.value]))).toEqual({ Рис: 190_000, Молоко: 33_000 });
  });

  it('«Плюсы и минусы»: списание риса −95 000, возврат молока −22 000; «Списано» панели — 95 000', async () => {
    const page = data(await runReport(w.ctx.admin, { reportId: 'pluses_minuses', filters: { period: DAY } }));
    const rows = page.rows.map((r) => `${r.source} ${r.value}`).sort();
    expect(rows).toEqual(['return -22000', 'write_off -95000']);
    const s = await summarizePlusesMinuses(w.ctx.admin, DAY);
    expect(s.total.writtenOff).toBe(95_000);
    expect(s.byLocation.find((l) => l.locationId === w.loc.warehouse)?.writtenOff).toBe(95_000);
    const d = data(await getAdminDashboard(w.ctx.admin, DAY));
    expect(d.tiles.writtenOffValue).toBe(95_000);
  });

  it('панель «Товары»: «Последняя цена» — своя у каждого товара (фрагмент purchasing, D11)', async () => {
    const d = data(await getAdminDashboard(w.ctx.admin, DAY));
    const last = Object.fromEntries(d.byProduct.map((p) => [p.productId, p.lastPrice]));
    expect(last).toEqual({ [w.products.rice]: PRICE.rice, [w.products.milk]: PRICE.milk });
  });
});
