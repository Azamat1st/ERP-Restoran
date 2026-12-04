import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, getDocument, postMovements, type DocumentView } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { confirmReceipt, getBlindSheet, recount } from './index';

// D06 (§9): пока пересчёт доступен, принимающая сторона не видит у входящего ни количеств, ни фото — ни в сверке, ни на /doc/<входящий>.
let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const DAY = 24 * 3_600_000;
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

/** «Купил сам» в ресторан 1: 50 кг риса и 10 л молока, с фото чека. */
async function selfPurchase(): Promise<{ id: Id; photo: Id }> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const id = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 210000, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, lines: [{ productId: w.products.rice, qty: 50, unit: null, pricePerUnit: 4000, priceConfirmed: true },
      { productId: w.products.milk, qty: 10, unit: null, pricePerUnit: 1000, priceConfirmed: true }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
  return { id, photo };
}

async function receive(ctx: Ctx, documentId: Id, qtys: number[]) {
  const sheet = data(await getBlindSheet(ctx, { documentId }));
  return data(await confirmReceipt(ctx, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: ctx.now.toISOString(),
    lines: sheet.lines.map((l, i) => ({ lineId: l.lineId, productId: l.productId, qty: qtys[i] })) }));
}

const view = async (ctx: Ctx, id: Id) => data(await getDocument(ctx, { id }));

function expectBlind(doc: DocumentView, photo: Id | null) {
  expect(doc.blind).toBe(true);
  expect(doc.lines.length).toBeGreaterThan(0);
  for (const l of doc.lines) expect(l).toMatchObject({ qty: null, pieces: null, pieceWeights: null, enteredQty: null, orderedQty: null, pricePerUnit: null });
  expect(doc.photos).toEqual([]);
  expect(doc.revisions).toEqual([]);
  if (photo) expect(JSON.stringify(doc)).not.toContain(photo);
}

const qtys = (doc: DocumentView) => doc.lines.map((l) => l.qty);

describe('D06: входящий в окне пересчёта — слепой вид для принимающей стороны', () => {
  it('после приёмки с расхождением и до пересчёта — без количеств и фото; админ и автор видят всё; после пересчёта — полный вид', async () => {
    const { id, photo } = await selfPurchase();
    const r = await receive(w.ctx.rest1, id, [45, 10]);
    expect(r.comparison?.canRecount).toBe(true);

    expectBlind(await view(w.ctx.rest1, id), photo);
    for (const ctx of [w.ctx.admin, w.ctx.purchaser]) {
      const full = await view(ctx, id);
      expect(qtys(full)).toEqual([50, 10]);
      expect(full.photos.map((p) => p.fileId)).toEqual([photo]);
    }

    data(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines: [{ productId: w.products.rice, qty: 46 }] }));
    const after = await view(w.ctx.rest1, id);
    expect(after.blind).toBe(false);
    expect(qtys(after)).toEqual([50, 10]);
    expect(after.photos.map((p) => p.fileId)).toEqual([photo]);
  });

  it('день бизнеса кончился без пересчёта — полный вид', async () => {
    const { id, photo } = await selfPurchase();
    await receive(w.ctx.rest1, id, [45, 10]);
    expectBlind(await view(w.ctx.rest1, id), photo);
    w.setNow(new Date(T0.getTime() + DAY));
    const next = await view(w.ctx.rest1, id);
    expect(qtys(next)).toEqual([50, 10]);
    expect(next.photos.map((p) => p.fileId)).toEqual([photo]);
  });

  it('отгрузка: принимающая точка в окне — вслепую, отправитель видит всё; сошлось сразу — окна нет', async () => {
    const make = (qty: number) => withTx(async (tx) => {
      const d = await createDocument(tx, w.ctx.warehouse, { type: 'transfer', kind: 'without_request', status: 'in_transit', locationId: w.loc.warehouse,
        fromLocationId: w.loc.warehouse, toLocationId: w.loc.rest1, lines: [{ productId: w.products.rice, qty }], idempotencyKey: randomUUID() });
      await postMovements(tx, { documentId: d.id });
      return d.id;
    });
    const short = await make(10);
    await receive(w.ctx.rest1, short, [8]);
    expectBlind(await view(w.ctx.rest1, short), null);
    expect(qtys(await view(w.ctx.warehouse, short))).toEqual([10]);

    const exact = await make(10);
    await receive(w.ctx.rest1, exact, [10]);
    expect(qtys(await view(w.ctx.rest1, exact))).toEqual([10]);
  });
});
