// ОПиУ: «продукты» — принятое по цене оценки (количество × цена оценки), строка вида goods отрицательная; «Долги поставщикам»: управляющий после приёмки видит строку своей точки.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { suppliers } from '@/db/schema';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { submitPurchase } from '@/domain/purchasing';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import type { Ctx } from '@/domain/platform/types';
import { runReport } from './index';

let w: World;
const PRICE = 100_000;
const QTY = 3;
const WIDE = { period: { from: '2000-01-01', to: '2099-12-31' } };

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T => {
  if (!r.ok) throw new Error(r.error.code);
  return r.data;
};
const rows = async (ctx: Ctx, reportId: 'pnl' | 'supplier_debts', filters: Record<string, unknown> = {}) => must(await runReport(ctx, { reportId, filters })).rows;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await getDb().update(suppliers).set({ paymentDelayDays: 7 }).where(eq(suppliers.id, w.suppliers.meatYard));
});

/** Закупка в долг (рис: количество × цена) на ресторан 1 и приёмка управляющим целиком. */
async function purchaseAndReceive(): Promise<string> {
  const who = w.ctx.purchaser;
  const photo = await fakePhoto(who, { purpose: 'receipt' });
  const bought = must(await submitPurchase(who, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1, invoiceNumber: null,
    noReceipt: false, receiptTotal: PRICE * QTY, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'debt', legalEntityId: LE.ip1,
    lines: [{ productId: w.products.rice, qty: QTY, pricePerUnit: PRICE, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: who.now.toISOString() })) as { documentId: string };
  const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId: bought.documentId }));
  must(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId: bought.documentId,
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: QTY })), photoIds: [], clientCreatedAt: w.ctx.rest1.now.toISOString() }));
  return bought.documentId;
}

describe('ОПиУ: продукты по цене оценки', () => {
  it('принятое точкой даёт строку goods: минус количество × цена оценки (последняя закупка), у точки без приёмок строки нет', async () => {
    await purchaseAndReceive();
    const goods = (await rows(w.ctx.chief, 'pnl', WIDE)).filter((r) => r.kind === 'goods');
    expect(goods).toHaveLength(1);
    expect(goods[0]).toMatchObject({ location: 'Ресторан 1', amount: -(QTY * PRICE) });
  });
});

describe('«Долги поставщикам»: управляющий', () => {
  it('после приёмки управляющий точки видит строку своей точки, управляющий другой точки — нет', async () => {
    expect(await rows(w.ctx.rest1, 'supplier_debts')).toHaveLength(0);
    await purchaseAndReceive();
    const own = await rows(w.ctx.rest1, 'supplier_debts');
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ remaining: PRICE * QTY });
    expect(await rows(w.ctx.rest2, 'supplier_debts')).toHaveLength(0);
  });
});
