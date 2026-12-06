// Круг 3, часть A1 (решения 3–4, 8.2): партии мясного цеха, разделка, отход и тревога, цена оценки частей, отчёт «Разделка».
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { listAlerts } from '@/domain/alerts';
import { updateLocation } from '@/domain/catalog';
import { getBalance, getDocument } from '@/domain/ledger';
import { cancelRecent, ship } from '@/domain/movement';
import { withTx } from '@/domain/platform';
import { ALERT_STATUSES, type Ctx, type Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { getValuationPrice } from '@/domain/purchasing/prices';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { runReport } from '@/domain/reports';
import { deactivateRestWorker, fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { setMeatParts, type MeatParts } from '@/testkit/productionWorld';
import { getProductionSummary, listOpenBatches, recordCutting, type CuttingPartInput } from './index';

let w: World;
let parts: MeatParts;
let receiptId: Id;
const T0 = new Date('2026-12-04T07:40:00Z'); // 4 декабря, 12:40 в Ташкенте
const DAY = { from: '2026-12-04', to: '2026-12-04' };
/** Туша: 40 кг по 70 000 за кг (две туши по 20 кг). */
const CARCASS_PRICE = 70_000;
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const adminAtCex = (): Ctx => ({ ...w.ctx.admin, actingLocationId: w.loc.cex });
const qty = (locationId: Id, productId: Id) => withTx(async (tx) => (await getBalance(tx, { locationId, productId })).qty);
const valuation = (productId: Id) => withTx((tx) => getValuationPrice(tx, { productId, at: w.ctx.admin.now }));
const cuttingAlerts = async () => data(await listAlerts(w.ctx.admin, { type: ['cutting_over_waste'], status: [...ALERT_STATUSES] })).items;

/** Закупка туши в цех и приёмка приёмщиком цеха (две туши по 20 кг) — партия сырья. */
async function receiveCarcass(): Promise<Id> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const purchase = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard,
    toLocationId: w.loc.cex, invoiceNumber: null, noReceipt: false, receiptTotal: 40 * CARCASS_PRICE, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, lines: [{ productId: w.products.lambCarcass, qty: 40, pieces: 2, unit: null, pricePerUnit: CARCASS_PRICE, priceConfirmed: true }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
  const sheet = data(await getBlindSheet(w.ctx.cex, { documentId: purchase }));
  const r = data(await confirmReceipt(w.ctx.cex, { idempotencyKey: randomUUID(), documentId: purchase, photoIds: [], clientCreatedAt: T0.toISOString(),
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: null, pieceWeights: [20, 20] })) }));
  return r.receiptId;
}

const cut = (ctx: Ctx, rawQty: number, partsIn: CuttingPartInput[], over: Partial<{ key: string; receiptId: Id | null }> = {}) =>
  recordCutting(ctx, { idempotencyKey: over.key ?? randomUUID(), clientCreatedAt: ctx.now.toISOString(), receiptId: over.receiptId === undefined ? receiptId : over.receiptId,
    rawProductId: w.products.lambCarcass, rawQty, parts: partsIn, overdraftConfirmed: false });
const meatAndBones = (meat: number, bones: number): CuttingPartInput[] => [{ productId: parts.meat, qty: meat }, { productId: parts.bones, qty: bones }];

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
  parts = await setMeatParts(w);
  receiptId = await receiveCarcass();
});

describe('открытые партии (решения 4.3–4.4)', () => {
  it('после приёмки туши — партия с номером прихода и остатком; цена только у ролей с деньгами товара', async () => {
    const [batch, ...rest] = data(await listOpenBatches(w.ctx.cex));
    expect(rest).toEqual([]);
    expect(batch).toMatchObject({ receiptId, productId: w.products.lambCarcass, remainingQty: 40, supplierName: 'Мясной двор' });
    expect(batch.receiptNumber).toEqual(expect.any(Number));
    expect('unitCost' in batch).toBe(false);
    expect(data(await listOpenBatches(adminAtCex()))[0].unitCost).toBe(CARCASS_PRICE);
  });

  it('разделанное уходит из остатка партии; ресторан и гл. бухгалтер — FORBIDDEN', async () => {
    data(await cut(w.ctx.cex, 10, meatAndBones(7, 1)));
    expect(data(await listOpenBatches(w.ctx.cex))[0].remainingQty).toBe(30);
    expect(code(await listOpenBatches(w.ctx.rest1))).toBe('FORBIDDEN');
    expect(code(await listOpenBatches(w.ctx.chief))).toBe('FORBIDDEN');
  });
});

describe('разделка (решения 4.5–4.6)', () => {
  it('сырьё уходит, части приходят; себестоимость частей — стоимость взятого, поделённая по весу частей', async () => {
    const res = data(await cut(w.ctx.cex, 10, meatAndBones(7, 1)));
    expect([await qty(w.loc.cex, w.products.lambCarcass), await qty(w.loc.cex, parts.meat), await qty(w.loc.cex, parts.bones)]).toEqual([30, 7, 1]);
    const doc = data(await getDocument(w.ctx.admin, { id: res.documentId }));
    // 10 кг × 70 000 = 700 000 на 8 кг частей → 87 500 за кг у каждой части; сырьё — по цене партии.
    expect(doc.lines.map((l) => [l.productId, l.direction, l.qty, l.pricePerUnit])).toEqual([
      [w.products.lambCarcass, -1, 10, CARCASS_PRICE], [parts.meat, 1, 7, 87_500], [parts.bones, 1, 1, 87_500]]);
  });

  it('карточка: отход 2 кг (20 %) при норме 20 %, факт и норма каждой части; деньги — только учредителю', async () => {
    const { documentId } = data(await cut(w.ctx.cex, 10, meatAndBones(7, 1)));
    const admin = data(await getProductionSummary(w.ctx.admin, { documentId }));
    expect(admin).toMatchObject({ rawQty: 10, partsQty: 8, wasteQty: 2, wastePct: 20, normWastePct: 20, deviation: 0, overTolerance: false,
      receiptId, rawUnitCost: CARCASS_PRICE, wasteValue: 140_000 });
    expect(admin.parts.map((p) => [p.productId, p.factPct, p.normPct, p.unitCost])).toEqual([[parts.meat, 70, 70, 87_500], [parts.bones, 10, 10, 87_500]]);
    const own = data(await getProductionSummary(w.ctx.cex, { documentId }));
    expect(own.wasteQty).toBe(2);
    expect(['rawUnitCost' in own, 'wasteValue' in own, 'unitCost' in own.parts[0]]).toEqual([false, false, false]);
    expect(code(await getProductionSummary(w.ctx.rest1, { documentId }))).toBe('NOT_FOUND');
  });

  it('частей больше, чем взяли, и больше, чем осталось в партии, — VALIDATION; ничего не записано', async () => {
    const heavy = await cut(w.ctx.cex, 5, meatAndBones(4, 2));
    expect(heavy.ok ? null : heavy.error.fields).toEqual({ parts: 'production.cutting.err.partsOverRaw' });
    const over = await cut(w.ctx.cex, 41, meatAndBones(30, 3));
    expect(over.ok ? null : [over.error.fields, over.error.meta]).toEqual([{ rawQty: 'production.cutting.err.overBatch' }, { remaining: 40 }]);
    expect(await qty(w.loc.cex, w.products.lambCarcass)).toBe(40);
  });

  it('повтор ключа тем же автором — тот же документ с replayed', async () => {
    const key = randomUUID();
    const first = data(await cut(w.ctx.cex, 10, meatAndBones(7, 1), { key }));
    const again = await cut(w.ctx.cex, 10, meatAndBones(7, 1), { key });
    expect(again).toMatchObject({ ok: true, replayed: true, data: { documentId: first.documentId } });
    expect(await qty(w.loc.cex, w.products.lambCarcass)).toBe(30);
  });

  it('учредитель за цех — да; ресторан, гл. бухгалтер и производственный цех — FORBIDDEN', async () => {
    expect(code(await cut(adminAtCex(), 10, meatAndBones(7, 1)))).toBe('OK');
    expect(code(await cut(w.ctx.rest1, 10, meatAndBones(7, 1)))).toBe('FORBIDDEN');
    expect(code(await cut(w.ctx.chief, 10, meatAndBones(7, 1)))).toBe('FORBIDDEN');
    data(await updateLocation(w.ctx.admin, { id: w.loc.cex, cexKind: 'production' }));
    expect(code(await cut(w.ctx.cex, 10, meatAndBones(7, 1)))).toBe('FORBIDDEN');
  });
});

describe('тревога cutting_over_waste (решение 4.7)', () => {
  it('отклонение ровно в допуске (2 п. п.) — без тревоги; выше — тревога учредителю с полями', async () => {
    data(await cut(w.ctx.cex, 10, meatAndBones(6.8, 1))); // отход 22 % при норме 20 % — ровно допуск
    expect(await cuttingAlerts()).toEqual([]);
    const { documentId } = data(await cut(w.ctx.cex, 10, meatAndBones(6, 1))); // отход 30 % — отклонение 10 п. п.
    const [alert, ...rest] = await cuttingAlerts();
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ status: 'open', document: { id: documentId }, responsible: { userId: w.ctx.cex.actor.userId },
      data: { rawQty: 10, wastePct: 30, normWastePct: 20, deviation: 10, wasteValue: 210_000 } });
  });

  it('«Отменить запись» возвращает остатки и закрывает тревогу сама', async () => {
    const { documentId } = data(await cut(w.ctx.cex, 10, meatAndBones(6, 1)));
    data(await cancelRecent(w.ctx.cex, { documentId }));
    expect([await qty(w.loc.cex, w.products.lambCarcass), await qty(w.loc.cex, parts.meat)]).toEqual([40, 0]);
    expect((await cuttingAlerts()).map((a) => a.status)).toEqual(['auto_closed']);
    expect(data(await listOpenBatches(w.ctx.cex))[0].remainingQty).toBe(40);
  });
});

describe('цена оценки и поставка в ресторан (решения 3.1–3.3, R08)', () => {
  it('у части туши цена оценки = себестоимость разделки; у туши — прежняя цена закупки', async () => {
    data(await cut(w.ctx.cex, 10, meatAndBones(7, 1)));
    expect([await valuation(parts.meat), await valuation(w.products.lambCarcass)]).toEqual([87_500, CARCASS_PRICE]);
  });

  it('цех отгрузил 5 кг баранины, ресторан принял 4,5 кг: received = 4,5 × 87 500', async () => {
    data(await cut(w.ctx.cex, 10, meatAndBones(7, 1)));
    const shipped = data(await ship(w.ctx.cex, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
      lines: [{ productId: parts.meat, qty: 5 }], reasonCode: null, reasonText: 'в ресторан', photoIds: [], carrier: { unsignedReason: 'сам отвёз' },
      overdraftConfirmed: false, clientCreatedAt: T0.toISOString() }));
    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId: shipped.documentId }));
    data(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId: shipped.documentId, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 4.5 })) }));
    const report = data(await runReport(w.ctx.admin, { reportId: 'received', filters: { period: DAY, location: w.loc.rest1 } }));
    expect(report.rows.map((r) => [r.product, r.qty, r.value])).toEqual([['Баранина', 4.5, 393_750]]);
  });
});

describe('отчёт «Разделка» (решение 8.2)', () => {
  it('строка на разделку с цехом, отходом и нормой; отменённая не входит; итоги — кг и стоимость отхода', async () => {
    data(await cut(w.ctx.cex, 10, meatAndBones(7, 1)));
    const cancelled = data(await cut(w.ctx.cex, 5, meatAndBones(3, 1)));
    data(await cancelRecent(w.ctx.cex, { documentId: cancelled.documentId }));
    const report = data(await runReport(w.ctx.chief, { reportId: 'cutting', filters: { period: DAY } }));
    expect(report.rows.map((r) => [r.location, r.rawProduct, r.rawQty, r.partsQty, r.wasteQty, r.wastePct, r.normWastePct, r.deviation, r.wasteValue]))
      .toEqual([['Цех', 'Туша барана', 10, 8, 2, 20, 20, 0, 140_000]]);
    expect(report.totals).toMatchObject({ rawQty: 10, wasteQty: 2, wasteValue: 140_000 });
  });

  it('приёмщик цеха и управляющий — FORBIDDEN; фильтр по точке без разделок — ноль строк', async () => {
    data(await cut(w.ctx.cex, 10, meatAndBones(7, 1)));
    expect(code(await runReport(w.ctx.cex, { reportId: 'cutting', filters: { period: DAY } }))).toBe('FORBIDDEN');
    expect(code(await runReport(w.ctx.rest1, { reportId: 'cutting', filters: { period: DAY } }))).toBe('FORBIDDEN');
    expect(data(await runReport(w.ctx.admin, { reportId: 'cutting', filters: { period: DAY, location: w.loc.rest1 } })).rows).toEqual([]);
  });
});
