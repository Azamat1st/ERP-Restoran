// Перенос обещанной даты заказа поставщику (R26, R27): права, проверки даты, повтор ключа, тревога not_received с датой в ключе.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { listAlerts, raise } from '@/domain/alerts';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { confirmReceipt, getBlindSheet, runOverdueCheck } from '@/domain/receiving';
import { makeWorld, resetDb, type World } from '@/testkit';
import { cancelPurchase, getDeliveryDates, reportDeliveryDelay, submitPurchase, type PurchaseInput } from './index';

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

  it('the not_received key is unique per shift: X → Y → X raises again after the new overdue', async () => {
    const id = data(await submitPurchase(w.ctx.purchaser, orderInput())).documentId;
    data(await delay(w.ctx.purchaser, id, '2026-12-08'));
    expect((await check(AFTER_8TH)).raised).toBe(1);
    // Часы назад: дата X снова станет обещанной — ключ с датой совпал бы с уже закрытой тревогой, и новая просрочка не поднялась бы.
    const minutesAfterT0 = (m: number) => new Date(T0.getTime() + m * 60_000);
    w.setNow(minutesAfterT0(1));
    data(await delay(w.ctx.purchaser, id, '2026-12-10'));
    w.setNow(minutesAfterT0(2));
    data(await delay(w.ctx.purchaser, id, '2026-12-08'));
    expect((await notReceived()).map((a) => a.status)).toEqual(['auto_closed']);
    expect((await check(AFTER_8TH)).raised).toBe(1);
    expect((await notReceived()).map((a) => a.status).sort()).toEqual(['auto_closed', 'open']);
  });

  it('a shift and the acceptance close every open not_received of the order, whatever its key', async () => {
    const id = data(await submitPurchase(w.ctx.purchaser, orderInput()));
    const documentId = id.documentId;
    // Тревога с ключом прежнего вида (дата в ключе) — так их поднимала проверка до ключа по переносу.
    const legacy = (date: string) => withTx((tx) => raise(tx, { type: 'not_received', dedupeKey: `not_received:${documentId}:${date}`, at: AFTER_5TH,
      locationId: w.loc.rest1, documentId, data: { dueAt: AFTER_5TH.toISOString(), stage: 'count' } }));
    await legacy('2026-12-07');
    expect((await check(AFTER_5TH)).raised).toBe(1);
    w.setNow(AFTER_5TH);
    data(await delay(w.ctx.purchaser, documentId, '2026-12-08'));
    expect((await notReceived()).map((a) => a.status)).toEqual(['auto_closed', 'auto_closed']);
    await legacy('2026-12-08');
    expect((await check(AFTER_8TH)).raised).toBe(1);
    w.setNow(AFTER_8TH);
    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId }));
    data(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: AFTER_8TH.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 20 })) }));
    expect((await notReceived()).every((a) => a.status === 'auto_closed')).toBe(true);
  });

  it('a double tap with the same key replays under the order lock, not VALIDATION delayDate', async () => {
    const id = data(await submitPurchase(w.ctx.purchaser, orderInput())).documentId;
    const idempotencyKey = randomUUID();
    const both = await Promise.all([delay(w.ctx.purchaser, id, '2026-12-08', { idempotencyKey }), delay(w.ctx.purchaser, id, '2026-12-08', { idempotencyKey })]);
    expect(both.map(code)).toEqual(['OK', 'OK']);
    expect(both.filter((r) => (r as { replayed?: boolean }).replayed)).toHaveLength(1);
  });

  it('a shift of an accepted or a cancelled order is CONFLICT delayClosed', async () => {
    const accepted = data(await submitPurchase(w.ctx.purchaser, orderInput())).documentId;
    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId: accepted }));
    data(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId: accepted, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 20 })) }));
    expect(await delay(w.ctx.purchaser, accepted, '2026-12-08')).toMatchObject({ ok: false, error: { code: 'CONFLICT', messageKey: 'purchasing.err.delayClosed' } });
    const cancelled = data(await submitPurchase(w.ctx.purchaser, orderInput())).documentId;
    data(await cancelPurchase(w.ctx.purchaser, { documentId: cancelled, reason: 'поставщик отказал' }));
    expect(await delay(w.ctx.admin, cancelled, '2026-12-08')).toMatchObject({ ok: false, error: { code: 'CONFLICT', messageKey: 'purchasing.err.delayClosed' } });
  });
});
