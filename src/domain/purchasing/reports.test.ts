import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { runReport } from '@/domain/reports';
import type { Ctx } from '@/domain/platform/types';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { submitPurchase, type PurchaseInput } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const rows = (r: Awaited<ReturnType<typeof runReport>>) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data.rows; };
const PERIOD = { period: { from: '2026-12-01', to: '2026-12-31' } };

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

async function buy(ctx: Ctx, over: Partial<PurchaseInput> = {}) {
  const photo = await fakePhoto(ctx, { purpose: 'goods', takenAt: null });
  const r = await submitPurchase(ctx, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.rest1,
    invoiceNumber: null, noReceipt: true, receiptTotal: null, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty: 50, pricePerUnit: 4000 }, { productId: w.products.milk, qty: 3, pricePerUnit: 1500 }],
    photos: [{ fileId: photo, role: 'goods' }], clientCreatedAt: T0.toISOString(), ...over });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
}

describe('отчёты закупок', () => {
  it('«Закупки»: сумма строк, метки и фильтр по метке', async () => {
    const a = await buy(w.ctx.purchaser);
    const [row] = rows(await runReport(w.ctx.admin, { reportId: 'purchases', filters: { ...PERIOD } }));
    // 50 × 40 ₽ + 3 × 15 ₽ = 2 045 ₽
    expect(row).toMatchObject({ number: a.number, sum: 204500, lineCount: 2, status: 'in_transit', kind: 'self' });
    expect(row.flags).toEqual(expect.arrayContaining(['withoutTask', 'noReceipt', 'photoNotCamera']));
    expect(rows(await runReport(w.ctx.admin, { reportId: 'purchases', filters: { ...PERIOD, flag: 'noReceipt' } }))).toHaveLength(1);
    expect(rows(await runReport(w.ctx.admin, { reportId: 'purchases', filters: { ...PERIOD, flag: 'byAdmin' } }))).toHaveLength(0);
  });

  it('«Мои закупки»: чужой закупщик чужих строк не видит', async () => {
    const mine = await buy(w.ctx.purchaser);
    await buy(w.ctx.purchaser2, { lines: [{ productId: w.products.rice, qty: 10, pricePerUnit: 4000 }] });
    expect(rows(await runReport(w.ctx.purchaser, { reportId: 'my_purchases', filters: { ...PERIOD } })).map((r) => r.number)).toEqual([mine.number]);
    expect(rows(await runReport(w.ctx.purchaser2, { reportId: 'my_purchases', filters: { ...PERIOD } })).map((r) => r.number)).not.toContain(mine.number);
  });

  it('«Мои закупки» у админа (и в режиме «Работать за: Закупщик»): только свои; чужой закупщик админских не видит', async () => {
    const admins = await buy(w.ctx.admin);
    const purchasers = await buy(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 10, pricePerUnit: 4000 }] });
    const numbers = async (ctx: Ctx) => rows(await runReport(ctx, { reportId: 'my_purchases', filters: { ...PERIOD } })).map((r) => r.number);
    expect(await numbers(w.ctx.admin)).toEqual([admins.number]);
    expect(await numbers(w.ctx.admin2)).toEqual([]);
    expect(await numbers(w.ctx.purchaser)).toEqual([purchasers.number]);
    expect(await numbers(w.ctx.purchaser2)).toEqual([]);
  });

  it('«История цен»: цена и рост к прошлой закупке', async () => {
    await buy(w.ctx.purchaser);
    w.setNow(new Date(T0.getTime() + 86_400_000));
    await buy(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 50, pricePerUnit: 4200 }] });
    const list = rows(await runReport(w.ctx.purchaser, { reportId: 'price_history', filters: { ...PERIOD, product: w.products.rice } }));
    expect(list.map((r) => [r.price, r.vsPrevPct])).toEqual([[4200, 5], [4000, null]]);
  });
});
