// АУДИТ (goods), инвариант 7: «одна открытая задача минимального остатка на товар и точку» (purchasing/minStock.ts).
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { setMinStock } from '@/domain/catalog';
import { writeOff } from '@/domain/movement';
import { cancelPurchase, submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, correctReceipt, getBlindSheet, recount } from '@/domain/receiving';
import { deactivateRestWorker, fakePhoto, makeWorld, resetDb, type World } from '@/testkit';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const must = <T>(r: { ok: true; data: T } | { ok: false }): T => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

type TaskRow = { id: string; status: string; qty: number; purchased: number };
async function riceTasks(): Promise<TaskRow[]> {
  const res = await getDb().execute(sql`SELECT id::text AS id, status, qty::float8 AS qty, purchased_qty::float8 AS purchased FROM purchase_tasks
    WHERE origin = 'min_stock' AND product_id = ${w.products.rice}::uuid AND to_location_id = ${w.loc.warehouse}::uuid ORDER BY created_at, id`);
  return res.rows as TaskRow[];
}
async function spoilOneKg(): Promise<void> {
  must(await writeOff(w.ctx.warehouse, { idempotencyKey: randomUUID(), reasonCode: 'spoiled', reasonText: null, photoIds: [await fakePhoto(w.ctx.warehouse, { purpose: 'damage' })],
    overdraftConfirmed: true, clientCreatedAt: T0.toISOString(), lines: [{ productId: w.products.rice, qty: 1 }] }));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
  must(await setMinStock(w.ctx.admin, { productId: w.products.rice, locationId: w.loc.warehouse, minQty: 100 }));
});

describe('АУДИТ goods: задача минимального остатка', () => {
  it('задача куплена, до привоза остаток снова уменьшился, закупку отменили — открытая задача на товар и точку остаётся одна', async () => {
    await spoilOneKg(); // остаток ниже минимума → задача № 1
    const [first] = await riceTasks();
    expect(first).toMatchObject({ status: 'open' });

    const purchase = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'supplier_order', supplierId: w.suppliers.dairy,
      toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-06', deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: first.qty, unit: null, pricePerUnit: 10_000, priceConfirmed: true, taskIds: [first.id] }], photos: [],
      clientCreatedAt: T0.toISOString() }));
    expect((await riceTasks()).map((t) => t.status)).toEqual(['done']);

    await spoilOneKg(); // товар ещё едет, остаток снова уменьшился → задача № 2 на тот же товар и точку
    must(await cancelPurchase(w.ctx.purchaser, { documentId: purchase.documentId, reason: 'поставщик не привезёт' })); // задача № 1 возвращается в работу

    const open = (await riceTasks()).filter((t) => t.status === 'open' || t.status === 'in_progress');
    expect(open.map((t) => ({ qty: t.qty, purchased: t.purchased }))).toHaveLength(1);
    expect(open[0].id).not.toBe(first.id); // в работе остаётся та, что уже открыта; вернувшаяся — отменена, а не вторая открытая
    expect((await riceTasks()).find((t) => t.id === first.id)).toMatchObject({ status: 'cancelled', purchased: 0 });
  });

  it('задача куплена, до привоза остаток снова уменьшился, привезли меньше — недостача приёмки не открывает вторую задачу на товар и точку', async () => {
    await spoilOneKg(); // задача № 1
    const [first] = await riceTasks();
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const purchase = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
      toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: first.qty * 10_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: first.qty, unit: null, pricePerUnit: 10_000, priceConfirmed: true, taskIds: [first.id] }],
      photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
    await spoilOneKg(); // товар ещё едет → задача № 2
    expect((await riceTasks()).map((t) => t.status).sort()).toEqual(['done', 'open']);

    const sheet = must(await getBlindSheet(w.ctx.warehouse, { documentId: purchase }));
    must(await confirmReceipt(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: purchase, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: first.qty - 25 })) })); // недостача 25 кг возвращает задачу № 1 в работу

    const tasks = await riceTasks();
    expect(tasks.filter((t) => t.status === 'open' || t.status === 'in_progress')).toHaveLength(1);
    expect(tasks.find((t) => t.id === first.id)).toMatchObject({ status: 'cancelled' });
  });
  it('исправление приёмки уменьшило остаток склада ниже минимума — задача минимального остатка заведена, как при любом уменьшении', async () => {
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const purchase = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.warehouse,
      invoiceNumber: null, noReceipt: false, receiptTotal: 1_200_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: 120, unit: null, pricePerUnit: 10_000, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
      clientCreatedAt: T0.toISOString() })).documentId;
    const sheet = must(await getBlindSheet(w.ctx.warehouse, { documentId: purchase }));
    const receiptId = must(await confirmReceipt(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: purchase, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 120 })) })).receiptId;
    expect(await riceTasks()).toEqual([]); // 120 кг при минимуме 100 — задачи нет

    must(await correctReceipt(w.ctx.admin, { idempotencyKey: randomUUID(), receiptId, expectedRevision: 1, reason: 'на деле привезли 50 кг',
      lines: [{ lineId: null, productId: w.products.rice, qty: 50 }] })); // остаток 50 кг < минимума 100

    expect((await riceTasks()).filter((t) => t.status === 'open')).toHaveLength(1);
  });

  it('пересчёт приёмки в тот же день уменьшил остаток склада ниже минимума — задача минимального остатка заведена', async () => {
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const purchase = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.warehouse,
      invoiceNumber: null, noReceipt: false, receiptTotal: 1_200_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: 120, unit: null, pricePerUnit: 10_000, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
      clientCreatedAt: T0.toISOString() })).documentId;
    const sheet = must(await getBlindSheet(w.ctx.warehouse, { documentId: purchase }));
    const receiptId = must(await confirmReceipt(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: purchase, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 150 })) })).receiptId; // насчитали 150 при 120 — вне допуска
    expect(await riceTasks()).toEqual([]);

    must(await recount(w.ctx.warehouse, { idempotencyKey: randomUUID(), receiptId, lines: [{ productId: w.products.rice, qty: 50 }] })); // пересчитали: 50 кг

    expect((await riceTasks()).filter((t) => t.status === 'open')).toHaveLength(1);
  });
});
