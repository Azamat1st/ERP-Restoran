// Аудит (ops, декабрь 2026): закупка из очереди телефона — повтор после потерянного ответа (OPS-1).
// Тесты утверждают ПРАВИЛЬНОЕ поведение; красный тест — находка (см. scratchpad/audit/ops.md).
import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { documents, products, suppliers } from '@/db/schema';
import { makeWorld, resetDb, type World } from '@/testkit';
import { submitPurchaseWithPhotos, type PurchaseInput } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const jpeg = () => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(32), Buffer.from([0xff, 0xd9])]));
const upload = () => [{ n: 0, bytes: jpeg(), mimeType: 'image/jpeg', role: 'receipt' as const, exifTakenAt: T0.toISOString(), fileModifiedAt: null }];
// 2 мешка риса × 40 ₽ = 2 000 ₽, чек приложен.
const payload = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({ idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
  toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null,
  deliveryNote: null, lines: [{ productId: w.products.rice, qty: 2, unit: 'мешок', pricePerUnit: 4000 }],
  photos: [{ fileId: 'local:0', role: 'receipt' }], clientCreatedAt: T0.toISOString(), ...over });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('аудит: закупка из очереди — потерянный ответ и повтор', () => {
  it('OPS-1: ответ потерялся, поставщика за это время отключили — повтор того же ключа отвечает прежней закупкой (replayed), а не отказом', async () => {
    const input = { payload: payload(), photos: upload() };
    const first = await submitPurchaseWithPhotos(w.ctx.purchaser, input);
    expect(first.ok).toBe(true);
    // телефон ответа не получил; пока запись ждала в очереди, гл. бухгалтер отключил поставщика
    await getDb().update(suppliers).set({ isActive: false }).where(eq(suppliers.id, w.suppliers.marketSeller));
    w.setNow(new Date(T0.getTime() + 26 * 3600 * 1000));
    const again = await submitPurchaseWithPhotos(w.ctx.purchaser, input);
    expect(again).toMatchObject({ ok: true, replayed: true });
    // закупка на сервере одна — это и должен узнать телефон
    expect(await getDb().select({ id: documents.id }).from(documents).where(eq(documents.idempotencyKey, input.payload.idempotencyKey))).toHaveLength(1);
  });

  it('OPS-1: то же, когда за время ожидания отключили товар', async () => {
    const input = { payload: payload(), photos: upload() };
    expect((await submitPurchaseWithPhotos(w.ctx.purchaser, input)).ok).toBe(true);
    await getDb().update(products).set({ isActive: false }).where(eq(products.id, w.products.rice));
    const again = await submitPurchaseWithPhotos(w.ctx.purchaser, input);
    expect(again).toMatchObject({ ok: true, replayed: true });
  });
});
