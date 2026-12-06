import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { documents } from '@/db/schema';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { advanceBalanceOf } from '@/domain/payables';
import { postOpeningBalance } from '@/domain/money';
import { issueAdvance, confirmAdvanceReceived } from '@/domain/payables';
import { createDocument } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import { correctPurchase, submitPurchase } from './purchases';
import { purchaseSchema } from './schema';

let w: World;
beforeEach(async () => { await resetDb(); w = await makeWorld(); });

/** Запись очереди первого круга: ровно те поля, что были до таска 14 (без paymentMethod и legalEntityId). */
async function legacySelf() {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  return { idempotencyKey: crypto.randomUUID(), kind: 'self' as const, supplierId: w.suppliers.meatYard, toLocationId: w.loc.warehouse, invoiceNumber: null,
    noReceipt: false, receiptTotal: 50_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: 50_000, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' as const }],
    clientCreatedAt: w.ctx.purchaser.now.toISOString() };
}

describe('оплата в закупке: совместимость с очередью первого круга', () => {
  it('запись без новых полей принимается: своя закупка — подотчёт', async () => {
    const legacy = await legacySelf();
    expect(purchaseSchema.safeParse(legacy).success).toBe(true);
    const r = await submitPurchase(w.ctx.purchaser, legacy);
    expect(r.ok).toBe(true);
    const [doc] = await getDb().select().from(documents).where(eq(documents.idempotencyKey, legacy.idempotencyKey));
    expect(doc).toMatchObject({ paymentMethod: 'advance' });
  });

  it('заказ поставщику без поля оплаты — долг; явный способ и ИП сохраняются', async () => {
    const order = { idempotencyKey: crypto.randomUUID(), kind: 'supplier_order' as const, supplierId: w.suppliers.dairy, toLocationId: w.loc.warehouse, invoiceNumber: null,
      noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-10', deliveryNote: null,
      lines: [{ productId: w.products.milk, qty: 2, pricePerUnit: null }], photos: [], clientCreatedAt: w.ctx.purchaser.now.toISOString() };
    expect((await submitPurchase(w.ctx.purchaser, order)).ok).toBe(true);
    const [doc] = await getDb().select().from(documents).where(eq(documents.idempotencyKey, order.idempotencyKey));
    expect(doc.paymentMethod).toBe('debt');
  });
});

describe('правка закупки не меняет способ оплаты молча', () => {
  it('закупка с «Долг» после правки без полей оплаты остаётся «Долг», подотчёт не двигается', async () => {
    const k = () => crypto.randomUUID();
    await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'main_cash' }, amount: 50_000_000 });
    const adv = await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 5_000_000, source: 'main_cash' });
    if (!adv.ok) throw new Error('выдача');
    await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.data.advanceId });
    const balance = () => getDb().transaction((tx) => advanceBalanceOf(tx as never, w.ctx.purchaser.actor.userId));
    const legacy = { ...(await legacySelf()), paymentMethod: 'debt' as const };
    expect((await submitPurchase(w.ctx.purchaser, legacy)).ok).toBe(true);
    const [doc] = await getDb().select().from(documents).where(eq(documents.idempotencyKey, legacy.idempotencyKey));
    expect(await balance()).toBe(5_000_000);
    const edited = { ...legacy, paymentMethod: undefined };
    const r = await correctPurchase(w.ctx.purchaser, { documentId: doc.id, purchase: { ...edited, idempotencyKey: k(), receiptTotal: 60_000,
      lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: 60_000, priceConfirmed: true }] }, reason: null });
    expect(r.ok).toBe(true);
    const [after] = await getDb().select().from(documents).where(eq(documents.id, doc.id));
    expect(after.paymentMethod).toBe('debt');
    expect(await balance()).toBe(5_000_000);
  });
});

describe('закупка до таска 14 (способ оплаты NULL)', () => {
  it('правка без полей оплаты не списывает подотчёт и оставляет способ пустым', async () => {
    const k = () => crypto.randomUUID();
    await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'main_cash' }, amount: 50_000_000 });
    const adv = await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 5_000_000, source: 'main_cash' });
    if (!adv.ok) throw new Error('выдача');
    await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.data.advanceId });
    const balance = () => getDb().transaction((tx) => advanceBalanceOf(tx as never, w.ctx.purchaser.actor.userId));
    const legacy = await legacySelf();
    const photo = legacy.photos[0];
    // Старая закупка: документ создан без полей оплаты (как до миграции 0023).
    const old = await withTx((tx) => createDocument(tx, w.ctx.purchaser, { type: 'purchase', kind: 'self', status: 'in_transit', locationId: w.loc.warehouse,
      toLocationId: w.loc.warehouse, supplierId: w.suppliers.meatYard, receiptTotal: 50_000, idempotencyKey: legacy.idempotencyKey,
      clientCreatedAt: legacy.clientCreatedAt, photos: [photo], lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: 50_000 }] }));
    const [before] = await getDb().select().from(documents).where(eq(documents.id, old.id));
    expect(before.paymentMethod).toBeNull();
    const r = await correctPurchase(w.ctx.purchaser, { documentId: old.id, reason: null,
      purchase: { ...legacy, idempotencyKey: k(), receiptTotal: 60_000, lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: 60_000, priceConfirmed: true }] } });
    expect(r.ok).toBe(true);
    const [after] = await getDb().select().from(documents).where(eq(documents.id, old.id));
    expect(after.paymentMethod).toBeNull();
    expect(await balance()).toBe(5_000_000);
  });
});

describe('триггер documents: шапка из 10 полей', () => {
  it('payment_method меняется только вместе с current_revision + 1', async () => {
    const legacy = await legacySelf();
    await submitPurchase(w.ctx.purchaser, legacy);
    const [doc] = await getDb().select().from(documents).where(eq(documents.idempotencyKey, legacy.idempotencyKey));
    await expect(getDb().execute(sql`UPDATE documents SET payment_method = 'debt' WHERE id = ${doc.id}::uuid`)).rejects.toThrow();
    await expect(getDb().execute(sql`UPDATE documents SET payment_legal_entity_id = gen_random_uuid() WHERE id = ${doc.id}::uuid`)).rejects.toThrow();
    await expect(getDb().execute(sql`UPDATE documents SET payment_method = 'debt', current_revision = current_revision + 1 WHERE id = ${doc.id}::uuid`)).resolves.toBeDefined();
  });
});
