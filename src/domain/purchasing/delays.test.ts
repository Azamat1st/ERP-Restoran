// Перенос обещанной даты заказа поставщику (R26, R27): права, проверки даты, повтор ключа, тревога not_received с датой в ключе.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { listAlerts } from '@/domain/alerts';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { runOverdueCheck } from '@/domain/receiving';
import { makeWorld, resetDb, type World } from '@/testkit';
import { getDeliveryDates, reportDeliveryDelay, submitPurchase, type PurchaseInput } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z'); // заказ обещан на 5 декабря
const AFTER_5TH = new Date('2026-12-06T12:00:00Z');
const AFTER_8TH = new Date('2026-12-09T12:00:00Z');
type R = { ok: boolean; error?: { code: string; fields?: Record<string, string> } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const orderInput = (): PurchaseInput => ({ idempotencyKey: randomUUID(), kind: 'supplier_order', supplierId: w.suppliers.dairy, toLocationId: w.loc.rest1,
  invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-05', deliveryNote: null,
  lines: [{ productId: w.products.milk, qty: 20, pricePerUnit: 1000 }], photos: [], clientCreatedAt: T0.toISOString() });
const delay = (ctx: Ctx, documentId: string, newPromisedDate: string | null, extra: { reasonCode?: string; reasonText?: string | null; idempotencyKey?: string } = {}) =>
  reportDeliveryDelay(ctx, { idempotencyKey: extra.idempotencyKey ?? randomUUID(), documentId, newPromisedDate,
    reasonCode: (extra.reasonCode ?? 'out_of_stock') as 'out_of_stock', reasonText: extra.reasonText ?? null });
const check = (at: Date) => withTx((tx) => runOverdueCheck(tx, { now: at }));
const notReceived = async () => data(await listAlerts(w.ctx.admin, { type: ['not_received'] })).items;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('getDeliveryDates', () => {
  it('the card block: promised date, overdue, history; the button only for the author and the founder before receipt; a foreign point is FORBIDDEN', async () => {
    const id = data(await submitPurchase(w.ctx.purchaser, orderInput())).documentId;
    expect(data(await getDeliveryDates(w.ctx.purchaser, { documentId: id }))).toEqual({ promisedDate: '2026-12-05', overdue: false, delays: [], canShift: true });
    w.setNow(AFTER_5TH);
    expect(data(await getDeliveryDates(w.ctx.rest1, { documentId: id }))).toMatchObject({ promisedDate: '2026-12-05', overdue: true, canShift: false });
    data(await delay(w.ctx.purchaser, id, '2026-12-08', { reasonCode: 'other', reasonText: 'склад закрыт' }));
    expect(data(await getDeliveryDates(w.ctx.admin, { documentId: id }))).toMatchObject({ promisedDate: '2026-12-08', overdue: false, canShift: true,
      delays: [{ fromDate: '2026-12-05', toDate: '2026-12-08', reasonCode: 'other', reasonText: 'склад закрыт', authorName: expect.any(String) }] });
    expect(code(await getDeliveryDates(w.ctx.rest2, { documentId: id }))).toBe('FORBIDDEN');
  });
});

describe('reportDeliveryDelay', () => {
  it('the order author and the founder may; another purchaser and the point are FORBIDDEN; dates and reasons are checked', async () => {
    const id = data(await submitPurchase(w.ctx.purchaser, orderInput())).documentId;
    expect(code(await delay(w.ctx.purchaser2, id, '2026-12-08'))).toBe('FORBIDDEN');
    expect(code(await delay(w.ctx.rest1, id, '2026-12-08'))).toBe('FORBIDDEN');
    const fieldOf = async (r: Promise<R>) => (await r).error?.fields ?? null;
    expect(await fieldOf(delay(w.ctx.purchaser, id, null))).toEqual({ newPromisedDate: 'purchasing.err.delayDateRequired' });
    expect(await fieldOf(delay(w.ctx.purchaser, id, '2026-12-04'))).toHaveProperty('newPromisedDate');
    expect(await fieldOf(delay(w.ctx.purchaser, id, '2026-12-05'))).toHaveProperty('newPromisedDate');
    expect(await fieldOf(delay(w.ctx.purchaser, id, '2026-12-08', { reasonCode: 'other' }))).toHaveProperty('reasonText');
    expect(code(await delay(w.ctx.purchaser, id, '2026-12-08', { reasonCode: 'other', reasonText: 'склад закрыт' }))).toBe('OK');
    expect(code(await delay(w.ctx.admin, id, '2026-12-09'))).toBe('OK');
  });

  it('a repeated key replays for the author and is CONFLICT for another; the shift closes not_received, the new date raises a new one', async () => {
    const id = data(await submitPurchase(w.ctx.purchaser, orderInput())).documentId;
    expect((await check(AFTER_5TH)).raised).toBe(1);
    w.setNow(AFTER_5TH);
    const idempotencyKey = randomUUID();
    const first = data(await delay(w.ctx.purchaser, id, '2026-12-08', { idempotencyKey }));
    expect(await delay(w.ctx.purchaser, id, '2026-12-08', { idempotencyKey })).toMatchObject({ ok: true, replayed: true, data: { delayId: first.delayId } });
    expect(await delay(w.ctx.admin, id, '2026-12-08', { idempotencyKey })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await notReceived()).toMatchObject([{ status: 'auto_closed', document: { id } }]);
    expect((await check(new Date('2026-12-08T10:00:00Z'))).raised).toBe(0);
    expect((await check(AFTER_8TH)).raised).toBe(1);
    // Дата снова прошла: «пока неизвестна» — причина пишется, тревога остаётся открытой.
    w.setNow(AFTER_8TH);
    expect(code(await delay(w.ctx.purchaser, id, null, { reasonCode: 'supplier_late' }))).toBe('OK');
    expect((await notReceived()).map((a) => a.status).sort()).toEqual(['auto_closed', 'open']);
  });
});
