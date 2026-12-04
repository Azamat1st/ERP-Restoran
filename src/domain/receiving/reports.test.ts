import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { submitPurchase } from '@/domain/purchasing';
import { runReport } from '@/domain/reports';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { confirmReceipt, getBlindSheet } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const period = { period: { from: '2026-12-04', to: '2026-12-04' } };
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

/** 50 кг риса × 40 ₽ в ресторан 1, пришло 45 кг: минус 5 кг = 200 ₽ (20 000 коп.). */
async function shortReceipt() {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const id = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty: 50, unit: null, pricePerUnit: 4000 }], photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
  const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId: id }));
  data(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId: id, photoIds: [], clientCreatedAt: T0.toISOString(),
    lines: [{ lineId: sheet.lines[0].lineId, productId: w.products.rice, qty: 45 }] }));
  return id;
}

describe('отчёты приёмки', () => {
  it('«Приёмки» и «Расхождения»: итог, сумма по зафиксированной цене, «не вслепую»; итоги', async () => {
    const id = await shortReceipt();
    const receipts = data(await runReport(w.ctx.admin, { reportId: 'receipts', filters: period }));
    expect(receipts.rows).toMatchObject([{ result: 'discrepancy', notBlind: 'false', recounted: 'false', incoming: { href: `/doc/${id}` } }]);
    const disc = data(await runReport(w.ctx.admin, { reportId: 'discrepancies', filters: period }));
    expect(disc.rows).toMatchObject([{ shortageValue: 20000, surplusValue: 0, status: 'open', notBlind: 'false' }]);
    expect(disc.totals).toMatchObject({ shortageValue: 20000 });
  });

  it('«Получено»: менеджер видит только свою точку и без суммы (D07); админ — сумму по цене закупки', async () => {
    await shortReceipt();
    const mine = data(await runReport(w.ctx.rest1, { reportId: 'received', filters: period }));
    expect(mine.rows).toMatchObject([{ product: 'Рис', qty: 45 }]);
    expect(mine.rows[0].value ?? null).toBeNull();
    expect(JSON.stringify(mine)).not.toContain('180000');
    expect(data(await runReport(w.ctx.admin, { reportId: 'received', filters: period })).rows).toMatchObject([{ product: 'Рис', qty: 45, value: 180000 }]);
    expect(data(await runReport(w.ctx.rest2, { reportId: 'received', filters: period })).rows).toHaveLength(0);
  });
});
