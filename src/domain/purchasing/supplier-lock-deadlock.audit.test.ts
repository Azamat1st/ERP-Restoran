// АУДИТ (goods), инвариант 10: два РАЗНЫХ одновременных запроса с одним поставщиком не должны взаимно блокироваться (повтора при 40P01 в withTx нет).
// Строку поставщика блокируют FOR UPDATE (payables/debts/ledger.ts lockSupplier) уже после вставки документа со ссылкой на него.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { returnToSupplier } from '@/domain/movement';
import type { Ctx } from '@/domain/platform/types';
import { submitPurchase, type PurchaseInput } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { deactivateRestWorker, fakePhoto, makeWorld, resetDb, type World } from '@/testkit';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const ROUNDS = 12;
type Res = { ok: boolean; error?: { code: string; messageKey?: string } };
const must = <T>(r: { ok: true; data: T } | { ok: false }): T => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const outcome = (r: PromiseSettledResult<Res>) => (r.status === 'rejected'
  ? `THROW ${String((r.reason as { cause?: { code?: string } })?.cause?.code ?? '')} ${String((r.reason as Error)?.message).replace(/\s+/g, ' ').slice(0, 90)}`
  : r.value.ok ? 'OK' : `${r.value.error!.code} ${r.value.error!.messageKey ?? ''}`.trim());

const order = (toLocationId: string): PurchaseInput => ({ idempotencyKey: randomUUID(), kind: 'supplier_order', supplierId: w.suppliers.dairy, toLocationId,
  invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-06', deliveryNote: null,
  lines: [{ productId: w.products.milk, qty: 20, unit: null, pricePerUnit: 8_000, priceConfirmed: true }], photos: [], clientCreatedAt: T0.toISOString() });

/** `ROUNDS` раз запускает пару разных запросов одновременно; возвращает ответы первого раунда, где не оба «OK». */
async function pairs(run: () => Promise<[Promise<Res>, Promise<Res>]>): Promise<string[]> {
  for (let round = 0; round < ROUNDS; round += 1) {
    const outcomes = (await Promise.allSettled(await run())).map(outcome);
    if (outcomes.some((o) => o !== 'OK')) return outcomes;
  }
  return ['OK', 'OK'];
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
});

describe('АУДИТ goods: одновременные записи с одним поставщиком', () => {
  it('два закупщика одновременно отправляют заказ одному поставщику (в долг) — оба заказа записаны', async () => {
    expect(await pairs(async () => [submitPurchase(w.ctx.purchaser, order(w.loc.rest1)), submitPurchase(w.ctx.purchaser2, order(w.loc.rest2))])).toEqual(['OK', 'OK']);
  });

  it('склад и цех одновременно оформляют возврат одному поставщику — оба возврата записаны', async () => {
    // цена оценки риса: закупка в долг у этого поставщика, принятая складом
    const purchase = must(await submitPurchase(w.ctx.purchaser, { ...order(w.loc.warehouse), lines: [{ productId: w.products.rice, qty: 100, unit: null,
      pricePerUnit: 10_000, priceConfirmed: true }] }));
    const sheet = must(await getBlindSheet(w.ctx.warehouse, { documentId: purchase.documentId }));
    must(await confirmReceipt(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: purchase.documentId, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 100 })) }));
    const giveBack = async (ctx: Ctx) => returnToSupplier(ctx, { idempotencyKey: randomUUID(), supplierId: w.suppliers.dairy, purchaseDocumentId: null, reasonCode: 'defect',
      reasonText: null, photoIds: [await fakePhoto(ctx, { purpose: 'damage' })], overdraftConfirmed: true, clientCreatedAt: T0.toISOString(),
      lines: [{ productId: w.products.rice, qty: 1 }] });
    expect(await pairs(async () => [giveBack(w.ctx.warehouse), giveBack(w.ctx.cex)])).toEqual(['OK', 'OK']);
  });
});
