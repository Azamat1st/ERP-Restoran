import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { discrepancies, documents, employees } from '@/db/schema';
import { act, listAlerts, listNotifications, type AlertType } from '@/domain/alerts';
import { createDocument, getBalance, getDocument, postMovements, type LineInput } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { cancelPurchase, correctPurchase, createTasks, submitPurchase, type PurchaseInput } from '@/domain/purchasing';
import { correctPurchaseAfterReceipt } from '@/domain/purchasing/purchases';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import {
  confirmReceipt, correctReceipt, getBlindSheet, getComparison, getIncomingComparison, isWithinTolerance, listAwaitingReceipt, receiveUnplanned, recount,
  runOverdueCheck, setDiscrepancyReasons, submitInvoice, type BlindSheet, type ReceiptLineInput,
} from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ALL = ['open', 'waiting_explanation', 'resolved', 'auto_closed'] as const;
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });
const alertsOf = async (type: AlertType) => data(await listAlerts(w.ctx.admin, { type: [type], status: [...ALL] })).items;
const statusOf = async (id: Id) => (await getDb().select({ s: documents.status }).from(documents).where(eq(documents.id, id)))[0].s;
const discOf = (incomingId: Id) => getDb().select().from(discrepancies).where(eq(discrepancies.incomingDocumentId, incomingId)).orderBy(discrepancies.createdAt);
// Рестораны остаток на экране не ведут (§4), но движения пишутся по всем точкам — читаем их напрямую.
const balance = (locationId: Id, productId: Id) => withTx(async (tx) => (await getBalance(tx, { locationId, productId })).qty);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

type PLine = { productId: Id; qty: number; pricePerUnit: number; pieces?: number };
/** «Купил сам» в ресторан 1: по умолчанию 50 кг риса × 40 ₽ (4 000 коп. за кг). */
async function selfPurchase(lines: PLine[] = [{ productId: w.products.rice, qty: 50, pricePerUnit: 4000 }], to = w.loc.rest1): Promise<Id> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const total = lines.reduce((s, l) => s + Math.round(l.qty * l.pricePerUnit), 0);
  return data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: to, invoiceNumber: null, noReceipt: false, receiptTotal: total, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: lines.map((l) => ({ ...l, unit: null, priceConfirmed: true })), photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: w.ctx.purchaser.now.toISOString() })).documentId;
}
/** Заказ поставщику: 20 л молока по согласованной цене 10 ₽, доставка 05.12. */
const orderInput = (): PurchaseInput => ({ idempotencyKey: randomUUID(), kind: 'supplier_order', supplierId: w.suppliers.dairy, toLocationId: w.loc.rest1,
  invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-05', deliveryNote: null,
  lines: [{ productId: w.products.milk, qty: 20, pricePerUnit: 1000 }], photos: [], clientCreatedAt: T0.toISOString() });

/** Отгрузка склад → ресторан 1 (документ таска 09 собирается через ledger). */
async function transfer(lines: LineInput[], ctx: Ctx = w.ctx.warehouse): Promise<Id> {
  return withTx(async (tx) => {
    const d = await createDocument(tx, ctx, { type: 'transfer', kind: 'without_request', status: 'in_transit', locationId: w.loc.warehouse,
      fromLocationId: w.loc.warehouse, toLocationId: w.loc.rest1, lines, idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: d.id });
    return d.id;
  });
}

type Q = number | null | 'none' | { weights: number[] };
async function receive(ctx: Ctx, documentId: Id, qtys: Q[], opts: { key?: string; sheetCtx?: Ctx; sheet?: BlindSheet; extra?: ReceiptLineInput[] } = {}) {
  const sheet = opts.sheet ?? data(await getBlindSheet(opts.sheetCtx ?? ctx, { documentId }));
  const lines: ReceiptLineInput[] = sheet.lines.map((l, i) => {
    const q = qtys[i];
    if (q === 'none') return { lineId: l.lineId, productId: l.productId, qty: null, notReceived: true };
    if (q && typeof q === 'object') return { lineId: l.lineId, productId: l.productId, qty: null, pieceWeights: q.weights };
    return { lineId: l.lineId, productId: l.productId, qty: q ?? null };
  });
  return confirmReceipt(ctx, { idempotencyKey: opts.key ?? randomUUID(), documentId, lines: [...lines, ...(opts.extra ?? [])], photoIds: [],
    clientCreatedAt: ctx.now.toISOString() });
}

describe('допуск (§9, §16) — таблица', () => {
  const t = { toleranceMeatSupplierPct: 1, toleranceMeatInternalPct: 0.5, toleranceWeightedPct: 1 };
  const pcs = { baseUnit: 'pcs' as const, isMeat: false, hasPieces: false };
  const kg = { baseUnit: 'kg' as const, isMeat: false, hasPieces: false };
  const meat = { baseUnit: 'kg' as const, isMeat: true, hasPieces: false };
  const carcass = { baseUnit: 'kg' as const, isMeat: true, hasPieces: true };
  it.each([
    ['штучный: −1 из 100', pcs, 'supplier', 100, 99, null, false],
    ['штучный: ровно', pcs, 'internal', 10, 10, null, true],
    ['штуки и вес: не хватает туши', carcass, 'supplier', 40, 40, -1, false],
    ['штуки и вес: штуки сошлись, вес −1%', carcass, 'supplier', 100, 99, 0, true],
    ['мясо от поставщика: −1% — в допуске', meat, 'supplier', 100, 99, null, true],
    ['мясо от поставщика: −1,1% — вне', meat, 'supplier', 100, 98.9, null, false],
    ['мясо между точками: −0,5% — в допуске', meat, 'internal', 100, 99.5, null, true],
    ['мясо между точками: −0,6% — вне', meat, 'internal', 100, 99.4, null, false],
    ['прочий весовой между точками: +1% — в допуске', kg, 'internal', 100, 101, null, true],
    ['прочий весовой от поставщика: −1,5% — вне', kg, 'supplier', 100, 98.5, null, false],
    ['ожидалось 0, пришло больше — излишек вне допуска', kg, 'supplier', 0, 0.1, null, false],
  ] as const)('%s', (_name, product, source, expected, received, diffPieces, within) => {
    expect(isWithinTolerance({ product, source, thresholds: t, expected, received, diffPieces })).toBe(within);
  });
});

describe('«Ждут приёмки» и слепота', () => {
  it('точка видит откуда, срок и этап, без количеств; через сутки — просрочено; чужая роль — FORBIDDEN', async () => {
    const id = await selfPurchase();
    const items = data(await listAwaitingReceipt(w.ctx.rest1));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ documentId: id, type: 'purchase', kind: 'self', lineCount: 1, stage: 'count', overdue: false,
      dueAt: new Date(T0.getTime() + DAY).toISOString(), from: { kind: 'supplier' } });
    expect(JSON.stringify(items)).not.toMatch(/qty|price|4000|"50"/i);
    expect(data(await listAwaitingReceipt(w.ctx.warehouse))).toHaveLength(0);
    expect(code(await listAwaitingReceipt(w.ctx.purchaser))).toBe('FORBIDDEN');
    w.setNow(new Date(T0.getTime() + 27 * HOUR));
    expect(data(await listAwaitingReceipt(w.ctx.rest1))[0].overdue).toBe(true);
  });

  it('история 45: слепой лист, просмотр документа и уведомления не отдают принимающему количества и цены', async () => {
    const id = await selfPurchase();
    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId: id }));
    expect(sheet.lines[0]).toMatchObject({ productId: w.products.rice, unit: 'kg' });
    expect(JSON.stringify(sheet)).not.toMatch(/qty|price|4000/i);
    const doc = data(await getDocument(w.ctx.rest1, { id }));
    expect(doc.lines.every((l) => l.qty === null && !l.pricePerUnit)).toBe(true);
    expect(doc.photos).toHaveLength(0);
    const notes = data(await listNotifications(w.ctx.rest1, {})).items;
    expect(notes.length).toBeGreaterThan(0);
    expect(JSON.stringify(notes)).not.toMatch(/qty|price|4000/i);
    expect(code(await getBlindSheet(w.ctx.rest2, { documentId: id }))).toBe('FORBIDDEN');
  });
});

describe('confirmReceipt', () => {
  it('сошлось: приёмка, остаток растёт на факт, входящий received, сразу результат', async () => {
    const id = await selfPurchase();
    const r = data(await receive(w.ctx.rest1, id, [50]));
    expect(r.next).toBe('result');
    expect(r.comparison).toMatchObject({ status: 'match', isBlind: true, discrepancyId: null });
    expect(r.comparison!.lines[0]).toMatchObject({ expected: 50, received: 50, diff: 0, withinTolerance: true, value: null });
    expect(await statusOf(id)).toBe('received');
    expect(await balance(w.loc.rest1, w.products.rice)).toBe(50);
    expect(await discOf(id)).toHaveLength(0);
  });

  it('история 47: пустая строка или пропущенная строка → VALIDATION; «Не пришло» и «+ Товар» принимаются', async () => {
    const id = await selfPurchase();
    expect(code(await receive(w.ctx.rest1, id, [null]))).toBe('VALIDATION');
    expect(code(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId: id, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: [{ lineId: null, productId: w.products.milk, qty: 2 }] }))).toBe('VALIDATION');
    const r = data(await receive(w.ctx.rest1, id, ['none'], { extra: [{ lineId: null, productId: w.products.milk, qty: 2 }] }));
    // D06: принимающему строки вне допуска приходят без «ожидалось» до пересчёта — полные числа читает админ.
    expect(data(await getComparison(w.ctx.admin, { receiptId: r.receiptId })).lines.map((l) => [l.expected, l.received])).toEqual([[50, 0], [0, 2]]);
    expect(r.comparison!.status).toBe('discrepancy');
    expect(await balance(w.loc.rest1, w.products.milk)).toBe(2);
  });

  it('истории 48 и 51: повтор ключа — тот же результат; вторая приёмка — CONFLICT с кем и когда; автор и чужая точка — FORBIDDEN', async () => {
    const id = await selfPurchase();
    expect(code(await receive(w.ctx.purchaser, id, [50], { sheetCtx: w.ctx.rest1 }))).toBe('FORBIDDEN');
    expect(code(await receive(w.ctx.rest2, id, [50], { sheetCtx: w.ctx.rest1 }))).toBe('FORBIDDEN');
    const key = randomUUID();
    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId: id }));
    const first = await receive(w.ctx.rest1, id, [50], { key, sheet });
    const again = await receive(w.ctx.rest1, id, [50], { key, sheet });
    expect(again.ok && again.replayed).toBe(true);
    expect(data(again).receiptId).toBe(data(first).receiptId);
    const second = await receive(asAdmin(w.loc.rest1), id, [50], { sheet });
    expect(second.ok ? null : second.error).toMatchObject({ code: 'CONFLICT', messageKey: 'receiving.err.alreadyReceived', meta: { by: expect.any(String), at: expect.any(String) } });
    expect(await balance(w.loc.rest1, w.products.rice)).toBe(50);
  });

  it('автор входящего не принимает его, даже админ', async () => {
    const id = await transfer([{ productId: w.products.rice, qty: 10 }], asAdmin(w.loc.warehouse));
    expect(code(await receive(asAdmin(w.loc.rest1), id, [10], { sheetCtx: w.ctx.rest1 }))).toBe('FORBIDDEN');
    expect(code(await receive(w.ctx.rest1, id, [10]))).toBe('OK');
  });

  it('вне допуска: расхождение open, входящий received_with_discrepancy, тревога админам и уведомление автору; суммы — только админу', async () => {
    const id = await selfPurchase();
    const r = data(await receive(w.ctx.rest1, id, [45]));
    expect(r.comparison).toMatchObject({ status: 'discrepancy', shortageValue: null, canRecount: true });
    expect(r.comparison!.lines[0]).toMatchObject({ received: 45, withinTolerance: false, value: null });
    expect(await statusOf(id)).toBe('received_with_discrepancy');
    const [d] = await discOf(id);
    expect(d).toMatchObject({ status: 'open', shortageValue: 20000, surplusValue: 0, isBlind: true });
    const [alert] = await alertsOf('receipt_discrepancy');
    expect(alert).toMatchObject({ status: 'open', responsible: { userId: w.ctx.purchaser.actor.userId }, document: { id } });
    expect(alert.actions.map((a) => a.id)).toEqual(['supplier_claim', 'purchaser_fault', 'write_off', 'ask']);
    const adminView = data(await getComparison(w.ctx.admin, { receiptId: r.receiptId }));
    expect(adminView.lines[0].value).toBe(-20000);
    expect(adminView.shortageValue).toBe(20000);
    expect(data(await getComparison(w.ctx.rest1, { receiptId: r.receiptId })).lines[0].value).toBeNull();
    expect(code(await getComparison(w.ctx.rest2, { receiptId: r.receiptId }))).toBe('FORBIDDEN');
    const mine = data(await listNotifications(w.ctx.purchaser, {})).items;
    expect(mine.some((n) => n.kind === 'discrepancy_on_mine')).toBe(true);
  });

  it('в допуске: расхождение сразу resolved within_tolerance, без тревоги, входящий received', async () => {
    const id = await selfPurchase();
    expect(data(await receive(w.ctx.rest1, id, [49.6])).comparison!.status).toBe('within_tolerance');
    expect(await discOf(id)).toMatchObject([{ status: 'resolved', resolution: 'within_tolerance' }]);
    expect(await statusOf(id)).toBe('received');
    expect(await alertsOf('receipt_discrepancy')).toHaveLength(0);
  });

  it('история 52: туши «по одной» — штуки и вес считаются; не хватает туши — тревога сразу', async () => {
    const ok = await selfPurchase([{ productId: w.products.lambCarcass, qty: 40, pieces: 2, pricePerUnit: 70000 }]);
    const r = data(await receive(w.ctx.rest1, ok, [{ weights: [20, 19.9] }]));
    expect(r.comparison!.lines[0]).toMatchObject({ received: 39.9, receivedPieces: 2, diffPieces: 0, withinTolerance: true });
    const short = await selfPurchase([{ productId: w.products.lambCarcass, qty: 40, pieces: 2, pricePerUnit: 70000 }]);
    const s = data(await receive(w.ctx.rest1, short, [{ weights: [20] }]));
    expect(data(await getComparison(w.ctx.admin, { receiptId: s.receiptId })).lines[0]).toMatchObject({ receivedPieces: 1, diffPieces: -1, withinTolerance: false });
    expect(await alertsOf('receipt_discrepancy')).toHaveLength(1);
  });

  it('админ через «Работать за точку»: не вслепую, «выполнил админ», метка на расхождении', async () => {
    const id = await selfPurchase();
    const r = data(await receive(asAdmin(w.loc.rest1), id, [45]));
    expect(r.comparison!.isBlind).toBe(false);
    const doc = data(await getDocument(w.ctx.admin, { id: r.receiptId }));
    expect(doc).toMatchObject({ performedByAdmin: true, isBlind: false });
    expect((await discOf(id))[0].isBlind).toBe(false);
    expect((await alertsOf('receipt_discrepancy'))[0].data.notBlind).toBe(true);
  });

  it('двойное нажатие с тем же ключом — обе попытки об одной приёмке (replayed), а не «Уже принято»', async () => {
    const id = await selfPurchase();
    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId: id }));
    const key = randomUUID();
    const [a, b] = await Promise.all([receive(w.ctx.rest1, id, [50], { key, sheet }), receive(w.ctx.rest1, id, [50], { key, sheet })]);
    expect([code(a), code(b)]).toEqual(['OK', 'OK']);
    expect(data(a).receiptId).toBe(data(b).receiptId);
    expect([a, b].filter((x) => x.ok && x.replayed)).toHaveLength(1);
  });
});

describe('R05.9: закупщик видит, чего и сколько не хватило', () => {
  it('getIncomingComparison: до приёмки null; автор видит разницу и сумму; чужие — FORBIDDEN', async () => {
    const id = await selfPurchase();
    expect(data(await getIncomingComparison(w.ctx.purchaser, { documentId: id }))).toBeNull();
    await receive(w.ctx.rest1, id, [45]);
    const mine = data(await getIncomingComparison(w.ctx.purchaser, { documentId: id }));
    expect(mine).toMatchObject({ status: 'discrepancy', incomingDocumentId: id, shortageValue: 20000 });
    expect(mine!.lines[0]).toMatchObject({ expected: 50, received: 45, diff: -5, value: -20000 });
    expect(code(await getIncomingComparison(w.ctx.rest2, { documentId: id }))).toBe('FORBIDDEN');
    expect(code(await getIncomingComparison(w.ctx.purchaser2, { documentId: id }))).toBe('FORBIDDEN');
  });

  it('заказ поставщику: пока накладная не внесена — null', async () => {
    const id = data(await submitPurchase(w.ctx.purchaser, orderInput())).documentId;
    await receive(w.ctx.rest1, id, [20]);
    expect(data(await getIncomingComparison(w.ctx.purchaser, { documentId: id }))).toBeNull();
  });

  it('«Заказано» у закупки по задаче — открытое количество задачи', async () => {
    const [taskId] = await withTx((tx) => createTasks(tx, w.ctx.admin, [{ productId: w.products.rice, qty: 40, toLocationId: w.loc.rest1, origin: 'min_stock' }]));
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const id = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
      toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 120000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, taskIds: [taskId], qty: 30, unit: null, pricePerUnit: 4000, priceConfirmed: true }],
      photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
    const r = data(await receive(w.ctx.rest1, id, [30]));
    expect(data(await getComparison(w.ctx.admin, { receiptId: r.receiptId })).lines[0]).toMatchObject({ ordered: 40, expected: 30, received: 30 });
  });
});

describe('D06: слепота до пересчёта', () => {
  const RICE_AND_MILK = () => [{ productId: w.products.rice, qty: 50, pricePerUnit: 4000 }, { productId: w.products.milk, qty: 10, pricePerUnit: 1000 }];

  it('принимающий не получает «заказано», «ожидалось» и разницу у строк вне допуска и не видит денег; админ видит всё', async () => {
    const id = await selfPurchase(RICE_AND_MILK());
    const r = data(await receive(w.ctx.rest1, id, [45, 10]));
    const views = [r.comparison!, data(await getComparison(w.ctx.rest1, { receiptId: r.receiptId })), data(await getIncomingComparison(w.ctx.rest1, { documentId: id }))!];
    for (const c of views) {
      expect(c.lines[0]).toEqual(expect.objectContaining({ received: 45, withinTolerance: false, ordered: null, expected: null, diff: null,
        expectedPieces: null, diffPieces: null, value: null }));
      expect(c.lines[1]).toMatchObject({ expected: 10, received: 10, diff: 0, value: null });
      expect(c).toMatchObject({ shortageValue: null, surplusValue: null, canRecount: true });
      expect(Object.values(c.lines[0])).not.toContain(50); // поля строки, а не подстрока JSON: случайный uuid с «50» её ломал
    }
    expect(data(await getComparison(w.ctx.admin, { receiptId: r.receiptId })).lines[0]).toMatchObject({ expected: 50, diff: -5 });
    const after = data(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines: [{ productId: w.products.rice, qty: 46 }] }));
    expect(after.comparison.lines[0]).toMatchObject({ expected: 50, received: 46, diff: -4, value: null });
  });

  it('день кончился без пересчёта — полная таблица', async () => {
    const id = await selfPurchase();
    const r = data(await receive(w.ctx.rest1, id, [45]));
    w.setNow(new Date(T0.getTime() + DAY));
    expect(data(await getComparison(w.ctx.rest1, { receiptId: r.receiptId })).lines[0]).toMatchObject({ expected: 50, diff: -5, value: null });
  });
});

describe('цена для суммы (§9)', () => {
  it('отгрузка — цена оценки (средняя за 30 дней, взвешенная), записывается и потом не меняется; нет закупок — «—»', async () => {
    w.setNow(new Date(T0.getTime() - 40 * DAY));
    await selfPurchase([{ productId: w.products.rice, qty: 10, pricePerUnit: 4000 }], w.loc.warehouse);
    w.setNow(new Date(T0.getTime() - 5 * DAY));
    await selfPurchase([{ productId: w.products.rice, qty: 20, pricePerUnit: 5000 }], w.loc.warehouse);
    w.setNow(new Date(T0.getTime() - DAY));
    await selfPurchase([{ productId: w.products.rice, qty: 30, pricePerUnit: 6000 }], w.loc.warehouse);
    w.setNow(T0);
    // (20 × 5000 + 30 × 6000) / 50 = 5600 коп. за кг; не хватает 1 кг.
    const id = await transfer([{ productId: w.products.rice, qty: 10 }, { productId: w.products.milk, qty: 5 }]);
    const r = data(await receive(w.ctx.rest1, id, [9, 4]));
    const view = data(await getComparison(w.ctx.admin, { receiptId: r.receiptId }));
    expect(view.lines.map((l) => l.value)).toEqual([-5600, null]);
    w.setNow(new Date(T0.getTime() + HOUR));
    await selfPurchase([{ productId: w.products.rice, qty: 100, pricePerUnit: 9000 }], w.loc.warehouse);
    expect(data(await getComparison(w.ctx.admin, { receiptId: r.receiptId })).lines[0].value).toBe(-5600);
  });
});

describe('заказ поставщику: шаг «Накладная»', () => {
  it('подсчёт → накладная (номер и фото обязательны) → цена выше заказа и недопоставка', async () => {
    const id = data(await submitPurchase(w.ctx.purchaser, orderInput())).documentId;
    const r = data(await receive(w.ctx.rest1, id, [18]));
    expect(r).toMatchObject({ next: 'invoice', comparison: null });
    expect(await statusOf(id)).toBe('received');
    expect(data(await listAwaitingReceipt(w.ctx.rest1))).toMatchObject([{ documentId: id, stage: 'invoice', receiptId: r.receiptId }]);
    const photo = await fakePhoto(w.ctx.rest1, { purpose: 'invoice' });
    const inv = { receiptId: r.receiptId, invoiceNumber: 'Н-17', photoIds: [photo], invoiceTotal: 19800,
      lines: [{ productId: w.products.milk, incomingLineId: null, invoiceQty: 18, invoicePrice: 1100 }] };
    expect(code(await submitInvoice(w.ctx.rest1, { ...inv, photoIds: [] }))).toBe('VALIDATION');
    expect(code(await submitInvoice(w.ctx.rest1, { ...inv, invoiceNumber: ' ' }))).toBe('VALIDATION');
    expect(code(await submitInvoice(w.ctx.rest2, inv))).toBe('FORBIDDEN');
    const done = data(await submitInvoice(w.ctx.rest1, inv)).comparison;
    expect(done.status).toBe('match');
    expect(done.lines[0]).toMatchObject({ ordered: 20, expected: 18, received: 18, diff: 0 });
    const growth = (await alertsOf('price_growth')).find((a) => a.data.aboveOrder === true);
    expect(growth?.data).toMatchObject({ newPrice: 1100, lastPrice: 1000 });
    expect(data(await listNotifications(w.ctx.purchaser, {})).items.some((n) => n.kind === 'short_delivery')).toBe(true);
    expect(data(await listAwaitingReceipt(w.ctx.rest1))).toHaveLength(0);
  });

  it('приход без заказа: поставщик → подсчёт → накладная; закупка unplanned от принимающего и тревога', async () => {
    expect(code(await receiveUnplanned(w.ctx.purchaser, { idempotencyKey: randomUUID(), supplierId: w.suppliers.meatYard, photoIds: [],
      clientCreatedAt: T0.toISOString(), lines: [{ lineId: null, productId: w.products.lambMeat, qty: 10 }] }))).toBe('FORBIDDEN');
    const r = data(await receiveUnplanned(w.ctx.cex, { idempotencyKey: randomUUID(), supplierId: w.suppliers.meatYard, photoIds: [],
      clientCreatedAt: T0.toISOString(), lines: [{ lineId: null, productId: w.products.lambMeat, qty: 10 }] }));
    expect(r.next).toBe('invoice');
    const purchase = data(await getDocument(w.ctx.admin, { id: r.purchaseId }));
    expect(purchase).toMatchObject({ type: 'purchase', kind: 'unplanned', author: { userId: w.ctx.cex.actor.userId } });
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(10);
    expect(await alertsOf('unplanned_delivery')).toHaveLength(1);
    const photo = await fakePhoto(w.ctx.cex, { purpose: 'invoice' });
    const done = data(await submitInvoice(w.ctx.cex, { receiptId: r.receiptId, invoiceNumber: 'Б-1', photoIds: [photo], invoiceTotal: 500000,
      lines: [{ productId: w.products.lambMeat, incomingLineId: null, invoiceQty: 10, invoicePrice: 50000 }] })).comparison;
    expect(done).toMatchObject({ status: 'match' });
  });
});

describe('пересчёт (история 50)', () => {
  it('в тот же день, один раз, только строки вне допуска; сошлось — тревога закрывается сама', async () => {
    const id = await selfPurchase([{ productId: w.products.rice, qty: 50, pricePerUnit: 4000 }, { productId: w.products.milk, qty: 10, pricePerUnit: 1000 }]);
    const r = data(await receive(w.ctx.rest1, id, [45, 10]));
    const lines = [{ productId: w.products.rice, qty: 50 }];
    expect(code(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines: [...lines, { productId: w.products.milk, qty: 10 }] }))).toBe('VALIDATION');
    expect(code(await recount(w.ctx.rest2, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines }))).toBe('FORBIDDEN');
    const done = data(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines })).comparison;
    expect(done).toMatchObject({ status: 'match', recounted: true, canRecount: false });
    expect(await balance(w.loc.rest1, w.products.rice)).toBe(50);
    // Обе записи созданы в один момент — порядок по времени не определён, сравниваем набором.
    expect((await discOf(id)).map((d) => `${d.status}:${d.resolution}`).sort()).toEqual(['resolved:matched_after_recount', 'superseded:null']);
    expect((await alertsOf('receipt_discrepancy'))[0]).toMatchObject({ status: 'auto_closed' });
    expect(await statusOf(id)).toBe('received');
    expect(code(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines }))).toBe('CONFLICT');
  });

  it('на следующий день пересчёт закрыт', async () => {
    const id = await selfPurchase();
    const r = data(await receive(w.ctx.rest1, id, [45]));
    w.setNow(new Date(T0.getTime() + DAY));
    expect(code(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines: [{ productId: w.products.rice, qty: 50 }] }))).toBe('CONFLICT');
  });
});

describe('решение админа и исправления после приёмки', () => {
  it('«Вина закупщика» ставит только метку: остаток не меняется, видно кто решил', async () => {
    const id = await selfPurchase();
    await receive(w.ctx.rest1, id, [45]);
    const [alert] = await alertsOf('receipt_discrepancy');
    // у закупщика есть карточка зарплаты: «вина закупщика» теперь пишет его долг (M-47), без карточки — VALIDATION (тест в payables/debts)
    await getDb().insert(employees).values({ fullName: 'Закупщик', position: 'Закупщик', employment: 'unofficial', status: 'active', userId: w.ctx.purchaser.actor.userId,
      createdByUserId: w.ctx.admin.actor.userId, createdAt: w.ctx.admin.now });
    // R31.1: учредителю маска окна пересчёта не действует — без причины он не решает.
    const [open] = await discOf(id);
    data(await setDiscrepancyReasons(w.ctx.admin, { discrepancyId: open.id, lines: [{ productId: w.products.rice, reasonCode: 'short_weight' }] }));
    data(await act(w.ctx.admin, { alertId: alert.id, actionId: 'purchaser_fault', employeeUserId: w.ctx.purchaser.actor.userId, comment: 'недовес' }));
    expect(await discOf(id)).toMatchObject([{ status: 'resolved', resolution: 'employee_fault', employeeUserId: w.ctx.purchaser.actor.userId,
      resolvedBy: w.ctx.admin.actor.userId, comment: 'недовес' }]);
    expect(await balance(w.loc.rest1, w.products.rice)).toBe(45);
  });

  it('correctReceipt: только админ и с причиной; прежнее расхождение superseded, сверка заново', async () => {
    const id = await selfPurchase();
    const r = data(await receive(w.ctx.rest1, id, [45]));
    const fix = { receiptId: r.receiptId, expectedRevision: 1, lines: [{ lineId: null, productId: w.products.rice, qty: 50 }] as ReceiptLineInput[] };
    expect(code(await correctReceipt(w.ctx.rest1, { ...fix, idempotencyKey: randomUUID(), reason: 'ошибка' }))).toBe('FORBIDDEN');
    expect(code(await correctReceipt(w.ctx.admin, { ...fix, idempotencyKey: randomUUID(), reason: '' }))).toBe('VALIDATION');
    expect(data(await correctReceipt(w.ctx.admin, { ...fix, idempotencyKey: randomUUID(), reason: 'пересчитали мешки' })).comparison.status).toBe('match');
    expect((await discOf(id)).map((d) => d.status)).toEqual(['superseded']);
    expect(await statusOf(id)).toBe('received');
    expect(await balance(w.loc.rest1, w.products.rice)).toBe(50);
  });

  it('история 37: после приёмки закупку исправляет только админ с причиной — сверка пересчитывается', async () => {
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const input: PurchaseInput = { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.rest1,
      invoiceNumber: null, noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: 50, unit: null, pricePerUnit: 4000 }], photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() };
    const id = data(await submitPurchase(w.ctx.purchaser, input)).documentId;
    await receive(w.ctx.rest1, id, [45]);
    const fixed = { ...input, receiptTotal: 180000, lines: [{ ...input.lines[0], qty: 45 }] };
    expect(code(await correctPurchase(w.ctx.purchaser, { documentId: id, purchase: fixed, reason: 'весы' }))).toBe('FORBIDDEN');
    // Админ после приёмки — только командой с ревизией формы и ключом; прежний путь закрыт.
    expect(code(await correctPurchase(w.ctx.admin, { documentId: id, purchase: fixed, reason: 'весы' }))).toBe('FORBIDDEN');
    const lineId = data(await getDocument(w.ctx.admin, { id })).lines[0].id;
    const edit = { documentId: id, expectedRevision: 1, lines: [{ lineId, qty: 45, pricePerUnit: 4000, pieces: null }] };
    expect(code(await correctPurchaseAfterReceipt(w.ctx.purchaser, { ...edit, idempotencyKey: randomUUID(), reason: 'весы' }))).toBe('FORBIDDEN');
    expect(code(await correctPurchaseAfterReceipt(w.ctx.admin, { ...edit, idempotencyKey: randomUUID(), reason: ' ' }))).toBe('VALIDATION');
    data(await correctPurchaseAfterReceipt(w.ctx.admin, { ...edit, idempotencyKey: randomUUID(), reason: 'на рынке недовесили' }));
    expect((await discOf(id)).map((d) => d.status)).toEqual(['superseded']);
    expect(await statusOf(id)).toBe('received');
  });
});

describe('сроки: runOverdueCheck (история 53)', () => {
  const check = (at: Date) => withTx((tx) => runOverdueCheck(tx, { now: at }));

  it('«купил сам» +24 ч: одна тревога на документ, закрывается сама при приёмке', async () => {
    const id = await selfPurchase();
    expect((await check(new Date(T0.getTime() + 23 * HOUR))).raised).toBe(0);
    expect((await check(new Date(T0.getTime() + 25 * HOUR))).raised).toBe(1);
    expect((await check(new Date(T0.getTime() + 26 * HOUR))).raised).toBe(0);
    expect(data(await listNotifications(w.ctx.rest1, {})).items.some((n) => n.kind === 'receipt_overdue')).toBe(true);
    w.setNow(new Date(T0.getTime() + 27 * HOUR));
    await receive(w.ctx.rest1, id, [50]);
    expect(await alertsOf('not_received')).toMatchObject([{ status: 'auto_closed', document: { id } }]);
  });

  it('отмена документа: тревога not_received закрывается сама на следующей проверке', async () => {
    const id = await selfPurchase();
    expect((await check(new Date(T0.getTime() + 25 * HOUR))).raised).toBe(1);
    w.setNow(new Date(T0.getTime() + 25.5 * HOUR));
    data(await cancelPurchase(w.ctx.purchaser, { documentId: id, reason: 'не привезли' }));
    expect(await alertsOf('not_received')).toMatchObject([{ status: 'open' }]);
    await check(new Date(T0.getTime() + 26 * HOUR));
    expect(await alertsOf('not_received')).toMatchObject([{ status: 'auto_closed', document: { id } }]);
  });

  it('заказ поставщику — к концу дня доставки по часовому поясу бизнеса', async () => {
    await submitPurchase(w.ctx.purchaser, orderInput());
    // Конец 05.12 в Ташкенте (UTC+5) — 05.12 19:00 UTC.
    expect((await check(new Date('2026-12-05T18:59:00Z'))).raised).toBe(0);
    expect((await check(new Date('2026-12-05T19:01:00Z'))).raised).toBe(1);
  });
});
