import { randomBytes, randomUUID } from 'node:crypto';
import { like } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { files } from '@/db/schema';
import { getDocument } from '@/domain/ledger';
import { makeWorld, resetDb, type World } from '@/testkit';
import { submitPurchaseWithPhotos, type PurchaseInput } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const jpeg = () => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(32), Buffer.from([0xff, 0xd9])]));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

// Как отправляет форма: фото в payload — "local:<n>", сами файлы — photo_<n>; 2 мешка риса × 40 ₽ = 2 000 ₽.
const payload = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({ idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
  toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null,
  deliveryNote: null, lines: [{ productId: w.products.rice, qty: 2, unit: 'мешок', pricePerUnit: 4000 }],
  photos: [{ fileId: 'local:0', role: 'receipt' }], clientCreatedAt: T0.toISOString(), ...over });
const upload = () => [{ n: 0, bytes: jpeg(), mimeType: 'image/jpeg', role: 'receipt' as const, exifTakenAt: T0.toISOString(), fileModifiedAt: null }];
const filesOf = (key: string) => getDb().select().from(files).where(like(files.idempotencyKey, `${key}:%`));

describe('submitPurchaseWithPhotos — POST /api/purchases', () => {
  it('фото и закупка одной транзакцией; три отправки с тем же ключом — один документ и одно фото', async () => {
    const input = { payload: payload(), photos: upload() };
    const results = [];
    for (let i = 0; i < 3; i += 1) results.push(await submitPurchaseWithPhotos(w.ctx.purchaser, input));
    const ids = new Set(results.map((r) => data(r).documentId));
    expect(ids.size).toBe(1);
    expect(results.map((r) => r.ok && r.replayed === true)).toEqual([false, true, true]);
    const doc = data(await getDocument(w.ctx.purchaser, { id: [...ids][0] }));
    expect([doc.status, doc.photos.length, doc.photoFlag]).toEqual(['in_transit', 1, 'ok']);
    expect(await filesOf(input.payload.idempotencyKey)).toHaveLength(1);
  });

  it('отказ закупки откатывает и фото', async () => {
    const input = { payload: payload({ receiptTotal: null }), photos: upload() };
    const r = await submitPurchaseWithPhotos(w.ctx.purchaser, input);
    expect(r.ok ? null : r.error.fields).toHaveProperty('receiptTotal');
    expect(await filesOf(input.payload.idempotencyKey)).toHaveLength(0);
  });

  it('чужая роль — FORBIDDEN, ничего не пишется', async () => {
    const input = { payload: payload(), photos: upload() };
    expect(code(await submitPurchaseWithPhotos(w.ctx.rest1, input))).toBe('FORBIDDEN');
    expect(await filesOf(input.payload.idempotencyKey)).toHaveLength(0);
  });
});
