import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDocument } from '@/domain/ledger';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { correctPurchaseAfterReceipt } from '@/domain/purchasing/purchases';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { confirmReceipt, correctReceipt, getBlindSheet } from './index';

// §7, история 37: исправление после приёмки собирается в домене под блокировкой документа, с ревизией, на которой открыта форма, и ключом повтора.
let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const failure = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : `${r.error!.code}:${r.error!.messageKey}`);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

/** «Купил сам» 50 кг риса × 40 ₽ (чек 2 000 ₽) в ресторан 1, принят как 45 кг — расхождение. */
async function receivedShort(): Promise<{ id: Id; lineId: Id; receiptId: Id }> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const id = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, lines: [{ productId: w.products.rice, qty: 50, unit: null, pricePerUnit: 4000, priceConfirmed: true }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
  const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId: id }));
  const r = data(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId: id, photoIds: [], clientCreatedAt: T0.toISOString(),
    lines: [{ lineId: sheet.lines[0].lineId, productId: w.products.rice, qty: 45 }] }));
  const doc = data(await getDocument(w.ctx.admin, { id }));
  return { id, lineId: doc.lines[0].id, receiptId: r.receiptId };
}

const fixPurchase = (ctx: Ctx, a: { id: Id; lineId: Id }, opts: { key?: string; revision?: number; qty?: number } = {}) =>
  correctPurchaseAfterReceipt(ctx, { idempotencyKey: opts.key ?? randomUUID(), documentId: a.id, expectedRevision: opts.revision ?? 1,
    lines: [{ lineId: a.lineId, qty: opts.qty ?? 45, pricePerUnit: 4000, pieces: null }], reason: 'на рынке недовесили' });

const fixReceipt = (ctx: Ctx, receiptId: Id, opts: { key?: string; revision?: number; qty?: number } = {}) =>
  correctReceipt(ctx, { idempotencyKey: opts.key ?? randomUUID(), receiptId, expectedRevision: opts.revision ?? 1,
    lines: [{ lineId: null, productId: w.products.rice, qty: opts.qty ?? 50 }], reason: 'пересчитали мешки' });

const revisionOf = async (id: Id) => data(await getDocument(w.ctx.admin, { id })).revision;

describe('исправление после приёмки: ревизия формы', () => {
  it('две правки закупки с одной ревизии: вторая — CONFLICT «обновите страницу», версия одна; причина правки — причина разницы с чеком', async () => {
    const a = await receivedShort();
    expect(data(await fixPurchase(w.ctx.admin, a, { qty: 45 })).revision).toBe(2);
    expect(failure(await fixPurchase(w.ctx.admin2, a, { qty: 48 }))).toBe('CONFLICT:receiving.err.staleRevision');
    const doc = data(await getDocument(w.ctx.admin, { id: a.id }));
    expect(doc.revision).toBe(2);
    expect(doc.lines[0]).toMatchObject({ qty: 45, pricePerUnit: 4000, priceConfirmed: true });
    expect(doc.revisions[1].header?.totalMismatchReason).toBe('на рынке недовесили');
  });

  it('две правки приёмки с одной ревизии: вторая — CONFLICT', async () => {
    const a = await receivedShort();
    expect(data(await fixReceipt(w.ctx.admin, a.receiptId, { qty: 50 })).comparison.status).toBe('match');
    expect(failure(await fixReceipt(w.ctx.admin2, a.receiptId, { qty: 47 }))).toBe('CONFLICT:receiving.err.staleRevision');
    expect(await revisionOf(a.receiptId)).toBe(2);
  });
});

describe('исправление после приёмки: повтор по ключу', () => {
  it('закупка: тот же ключ дважды — одна версия, второй ответ replayed; чужой админ с этим ключом — CONFLICT', async () => {
    const a = await receivedShort();
    const key = randomUUID();
    const first = await fixPurchase(w.ctx.admin, a, { key });
    const again = await fixPurchase(w.ctx.admin, a, { key });
    expect(data(first).revision).toBe(2);
    expect(again).toMatchObject({ ok: true, data: { revision: 2 }, replayed: true });
    expect(await revisionOf(a.id)).toBe(2);
    expect(failure(await fixPurchase(w.ctx.admin2, a, { key, revision: 2 }))).toBe('CONFLICT:ledger.idempotencyKeyTaken');
  });

  it('приёмка: тот же ключ дважды — одна версия, второй ответ replayed с той же сверкой', async () => {
    const a = await receivedShort();
    const key = randomUUID();
    const first = data(await fixReceipt(w.ctx.admin, a.receiptId, { key }));
    const again = await fixReceipt(w.ctx.admin, a.receiptId, { key });
    expect(again).toMatchObject({ ok: true, replayed: true, data: { comparison: { status: first.comparison.status } } });
    expect(await revisionOf(a.receiptId)).toBe(2);
  });
});
