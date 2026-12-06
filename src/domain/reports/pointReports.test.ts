import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { withTx } from '@/domain/platform';
import { clock } from '@/domain/platform/clock';
import { createDocument, postMovements } from '@/domain/ledger';
import { ship } from '@/domain/movement';
import { submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { runReport } from './engine';

let w: World;
const DAY = { from: '2026-12-04', to: '2026-12-04' };

async function seedWarehouseDay(): Promise<void> {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, { ...w.ctx.admin, actingLocationId: w.loc.warehouse }, { type: 'output', kind: null, status: 'posted',
      locationId: w.loc.warehouse, lines: [{ productId: w.products.rice, qty: 50 }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
  const shipped = await ship(w.ctx.warehouse, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
    lines: [{ productId: w.products.rice, qty: 10 }], reasonCode: null, reasonText: 'на банкет', photoIds: [],
    carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: clock.now().toISOString() });
  expect(shipped.ok).toBe(true);
}

const rowsOf = async (ctx: World['ctx'][keyof World['ctx']], reportId: 'location_daily' | 'supplier_receipts', filters: Record<string, unknown> = {}) => {
  const res = await runReport(ctx, { reportId, filters: { period: DAY, ...filters } });
  if (!res.ok) throw new Error(`${reportId}: ${res.error.code}`);
  return res.data;
};

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-04T08:00:00Z'));
  w = await makeWorld();
  await seedWarehouseDay();
});

describe('location_daily — товар за день по точке (U-46)', () => {
  it('склад видит свою точку: выпущено 50, отгружено 10, на конец 40; денежных колонок нет', async () => {
    const page = await rowsOf(w.ctx.warehouse, 'location_daily');
    expect(page.columns.map((c) => c.type)).not.toContain('money');
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({ location: 'Склад', beginQty: 0, receivedQty: 0, outputQty: 50, shippedQty: 10, writtenOffQty: 0, endQty: 40 });
  });

  it('сводка дня идёт первой: пришло / выпущено / отгружено / списано, а остатки на начало и конец — последним блоком', async () => {
    const page = await rowsOf(w.ctx.warehouse, 'location_daily');
    const ids = page.columns.map((c) => c.id);
    expect(ids.slice(3, 7)).toEqual(['receivedQty', 'outputQty', 'shippedQty', 'writtenOffQty']);
    expect(ids.slice(-2)).toEqual(['beginQty', 'endQty']);
  });

  it('чужая точка: менеджер ресторана не видит строк склада, даже если выбрал склад в фильтре', async () => {
    expect((await rowsOf(w.ctx.rest1, 'location_daily')).rows).toHaveLength(0);
    expect((await rowsOf(w.ctx.rest1, 'location_daily', { location: w.loc.warehouse })).rows).toHaveLength(0);
  });

  it('гл. бухгалтер и учредитель видят любую точку; роль без доступа получает отказ', async () => {
    expect((await rowsOf(w.ctx.chief, 'location_daily', { location: w.loc.warehouse })).rows).toHaveLength(1);
    expect((await rowsOf(w.ctx.admin, 'location_daily')).rows.length).toBeGreaterThan(0);
    const denied = await runReport(w.ctx.purchaser, { reportId: 'location_daily', filters: { period: DAY } });
    expect(denied.ok).toBe(false);
  });
});

describe('supplier_receipts — приёмки по поставщикам (U-46)', () => {
  it('без денежных колонок; роли склада и цеха имеют доступ, закупщик — нет', async () => {
    const page = await rowsOf(w.ctx.cex, 'supplier_receipts');
    expect(page.columns.map((c) => c.type)).not.toContain('money');
    expect(page.rows).toHaveLength(0);
    expect((await runReport(w.ctx.purchaser, { reportId: 'supplier_receipts', filters: { period: DAY } })).ok).toBe(false);
  });
});

/** Самозакупка на ресторан 1 и приёмка её менеджером: настоящая приёмка своей точки с поставщиком. */
async function receiveAtRest1(): Promise<void> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const sent = await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.rest1,
    invoiceNumber: null, noReceipt: false, receiptTotal: 200_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty: 50, pricePerUnit: 4000, unit: null, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: w.ctx.purchaser.now.toISOString() });
  if (!sent.ok) throw new Error(JSON.stringify(sent));
  const documentId = sent.data.documentId;
  const sheet = await getBlindSheet(w.ctx.rest1, { documentId });
  if (!sheet.ok) throw new Error(JSON.stringify(sheet));
  const done = await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: w.ctx.rest1.now.toISOString(),
    lines: sheet.data.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 50 })) });
  expect(done.ok).toBe(true);
}

describe('supplier_receipts — область точки', () => {
  it('своя приёмка видна менеджеру точки и учредителю; у чужой точки строк 0, даже если выбрана точка-владелец в фильтре', async () => {
    await receiveAtRest1();
    const own = await rowsOf(w.ctx.rest1, 'supplier_receipts');
    expect(own.rows).toHaveLength(1);
    expect(own.rows[0]).toMatchObject({ receiptsCount: 1, linesCount: 1 });
    expect((await rowsOf(w.ctx.admin, 'supplier_receipts')).rows).toHaveLength(1);
    expect((await rowsOf(w.ctx.rest2, 'supplier_receipts')).rows).toHaveLength(0);
    expect((await rowsOf(w.ctx.rest2, 'supplier_receipts', { location: w.loc.rest1 })).rows).toHaveLength(0);
  });
});
