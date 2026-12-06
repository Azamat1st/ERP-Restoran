import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { documents, documentLines, entityEvents, purchaseTasks } from '@/db/schema';
import { act, listAlerts } from '@/domain/alerts';
import { getDocument, transition } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import {
  cancelPurchase, cancelTask, checkPurchase, correctPurchase, createTasks, getPriceHistory, getPurchaseBootstrap, getPurchaserHome,
  listTasks, releaseTask, shareText, submitPurchase, takeTask, type PurchaseInput,
} from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const DAY = 86_400_000;
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

// 2 мешка риса = 50 кг × 40 ₽ = 2 000 ₽ (200 000 коп.).
async function self(ctx: Ctx = w.ctx.purchaser, over: Partial<PurchaseInput> = {}): Promise<PurchaseInput> {
  const photo = await fakePhoto(ctx, { purpose: 'receipt' });
  return { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.rest1, invoiceNumber: null,
    noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty: 2, unit: 'мешок', pricePerUnit: 4000 }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: w.ctx.purchaser.now.toISOString(), ...over };
}
const order = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({ idempotencyKey: randomUUID(), kind: 'supplier_order', supplierId: w.suppliers.dairy,
  toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-05',
  deliveryNote: 'утро', lines: [{ productId: w.products.milk, qty: 20, pricePerUnit: null }], photos: [], clientCreatedAt: T0.toISOString(), ...over });
const alertsOf = async (type: 'price_growth' | 'purchase_duplicate' | 'receipt_total_mismatch') =>
  data(await listAlerts(w.ctx.admin, { type: [type], status: ['open', 'waiting_explanation', 'resolved', 'auto_closed'] })).items;
const receive = (documentId: Id) => withTx((tx) => transition(tx, w.ctx.admin, { documentId, from: ['in_transit', 'ordered'], to: 'received', event: 'received' }));
const docRow = async (id: Id) => (await getDb().select().from(documents).where(eq(documents.id, id)))[0];

describe('submitPurchase', () => {
  it('«купил сам» → в пути: упаковки в базовые единицы, фото, без задачи, метка фото', async () => {
    const r = data(await submitPurchase(w.ctx.purchaser, await self()));
    expect(r).toMatchObject({ status: 'in_transit', alerts: [] });
    const [line] = await getDb().select().from(documentLines).where(eq(documentLines.documentId, r.documentId));
    expect([Number(line.qty), Number(line.enteredQty), line.enteredUnit]).toEqual([50, 2, 'мешок']);
    const doc = await docRow(r.documentId);
    expect([doc.withoutTask, doc.photoFlag, doc.locationId, doc.toLocationId]).toEqual([true, 'ok', w.loc.rest1, w.loc.rest1]);
  });

  it('заказ поставщику → заказано, без фото; без даты доставки — VALIDATION', async () => {
    expect(data(await submitPurchase(w.ctx.purchaser, order())).status).toBe('ordered');
    const bad = await submitPurchase(w.ctx.purchaser, order({ deliveryDate: null }));
    expect(bad.ok ? null : bad.error.fields).toHaveProperty('deliveryDate');
  });

  it.each([
    ['без фото', { photos: [] }, 'photos'],
    ['без цены', { lines: [{ productId: 'rice', qty: 1, pricePerUnit: null }] }, 'lines.0.pricePerUnit'],
    ['без итого по чеку', { receiptTotal: null }, 'receiptTotal'],
    ['«Без чека» без фото на весах', { noReceipt: true, receiptTotal: null }, 'photos'],
    ['кг с 4 знаками', { lines: [{ productId: 'rice', qty: 1.2345, pricePerUnit: 4000 }] }, 'lines.0.qty'],
  ])('«купил сам» %s — VALIDATION', async (_n, over, field) => {
    const input = await self(w.ctx.purchaser, over as Partial<PurchaseInput>);
    input.lines = input.lines.map((l) => ({ ...l, productId: l.productId === 'rice' ? w.products.rice : l.productId }));
    const r = await submitPurchase(w.ctx.purchaser, input);
    expect(r.ok ? null : r.error.fields).toHaveProperty([field]);
  });

  it('«Без чека» с фото товара на весах — сохраняется без итого', async () => {
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'goods' });
    const r = await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { noReceipt: true, receiptTotal: null, photos: [{ fileId: photo, role: 'goods' }] }));
    expect((await docRow(data(r).documentId)).noReceipt).toBe(true);
  });

  it('51 строка — VALIDATION; один и тот же ключ трижды — один документ; чужой ключ — CONFLICT', async () => {
    const base = await self();
    expect(code(await submitPurchase(w.ctx.purchaser, { ...base, lines: Array(51).fill(base.lines[0]) }))).toBe('VALIDATION');
    const a = await submitPurchase(w.ctx.purchaser, base);
    const b = await submitPurchase(w.ctx.purchaser, base);
    const c = await submitPurchase(w.ctx.purchaser, base);
    expect([data(a).documentId, data(b).documentId]).toEqual([data(c).documentId, data(c).documentId]);
    expect([a.ok && a.replayed, b.ok && b.replayed]).toEqual([undefined, true]);
    expect((await getDb().select().from(documents).where(eq(documents.idempotencyKey, base.idempotencyKey))).length).toBe(1);
    expect(code(await submitPurchase(w.ctx.purchaser2, base))).toBe('CONFLICT');
  });

  it('чужая роль — FORBIDDEN; админ закупает с меткой «выполнил админ»', async () => {
    expect(code(await submitPurchase(w.ctx.rest1, await self(w.ctx.rest1)))).toBe('FORBIDDEN');
    expect(code(await checkPurchase(w.ctx.rest1, await self(w.ctx.rest1)))).toBe('FORBIDDEN');
    const r = data(await submitPurchase(w.ctx.admin, await self(w.ctx.admin)));
    expect((await docRow(r.documentId)).performedByAdmin).toBe(true);
  });
});

describe('проверки на сервере и тревоги', () => {
  it('рост цены: одна тревога на закупку со всеми выросшими строками; отменённые не в счёт', async () => {
    const first = await self(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 50, pricePerUnit: 4000 },
      { productId: w.products.lambMeat, qty: 10, pricePerUnit: 100000 }], receiptTotal: 1200000 });
    data(await submitPurchase(w.ctx.purchaser, first));
    w.setNow(new Date(T0.getTime() + DAY));
    const second = await self(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 50, pricePerUnit: 4200 },
      { productId: w.products.lambMeat, qty: 10, pricePerUnit: 101100 }], receiptTotal: 1221000 });
    const warn = data(await checkPurchase(w.ctx.purchaser, second));
    expect(warn.lines.map((l) => l.priceGrowth?.pct)).toEqual([5, 1.1]);
    expect(data(await submitPurchase(w.ctx.purchaser, second)).alerts).toEqual(['price_growth']);
    const [alert] = await alertsOf('price_growth');
    expect(alert.data).toMatchObject({ lineCount: 2, newPrice: 4200, lastPrice: 4000, pct: 5 });
    expect(alert.responsible?.userId).toBe(w.ctx.purchaser.actor.userId);
    expect(alert.actions.map((a) => a.id)).toEqual(['accepted', 'ask_purchaser']);
  });

  it('рост к отменённой закупке тревоги не даёт', async () => {
    const first = data(await submitPurchase(w.ctx.purchaser, await self()));
    data(await cancelPurchase(w.ctx.purchaser, { documentId: first.documentId, reason: 'ошибка' }));
    const r = data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 50, pricePerUnit: 4400 }], receiptTotal: 220000 })));
    expect(r.alerts).toEqual([]);
  });

  it('сомнительная цена без «Цена верна» — VALIDATION; с галочкой — сохраняется', async () => {
    data(await submitPurchase(w.ctx.purchaser, await self()));
    const wild = await self(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 50, pricePerUnit: 40000 }], receiptTotal: 2000000 });
    expect(code(await submitPurchase(w.ctx.purchaser, wild))).toBe('VALIDATION');
    expect(code(await submitPurchase(w.ctx.purchaser, { ...wild, lines: [{ ...wild.lines[0], priceConfirmed: true }] }))).toBe('OK');
  });

  it('итого не сходится: без причины нельзя; с причиной — тревога; исправили и сошлось — закрылась сама', async () => {
    const off = await self(w.ctx.purchaser, { receiptTotal: 212000 });
    expect(code(await submitPurchase(w.ctx.purchaser, off))).toBe('VALIDATION');
    const r = data(await submitPurchase(w.ctx.purchaser, { ...off, totalMismatchReason: 'цена за мешок' }));
    expect(r.alerts).toEqual(['receipt_total_mismatch']);
    expect((await alertsOf('receipt_total_mismatch'))[0].data).toMatchObject({ linesSum: 200000, receiptTotal: 212000, diff: 12000 });
    data(await correctPurchase(w.ctx.purchaser, { documentId: r.documentId, purchase: { ...off, receiptTotal: 200000 }, reason: 'опечатка' }));
    expect((await alertsOf('receipt_total_mismatch'))[0].status).toBe('auto_closed');
  });

  it('тревога «итого не сходится» видна главному бухгалтеру, но не менеджеру точки (M-43)', async () => {
    data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { receiptTotal: 212000, totalMismatchReason: 'цена за мешок' })));
    const ids = async (ctx: Ctx) => { const r = await listAlerts(ctx, { type: ['receipt_total_mismatch'] }); return r.ok ? r.data.items.length : 0; };
    expect(await ids(w.ctx.chief)).toBe(1);
    expect(await ids(w.ctx.rest1)).toBe(0);
  });

  it('дубль по номеру накладной без пробелов и регистра: предупреждение, тревога, «Дубль» отменяет закупку в пути', async () => {
    const first = data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { invoiceNumber: 'AB 12' })));
    w.setNow(new Date(T0.getTime() + 30 * DAY));
    const again = await self(w.ctx.purchaser, { invoiceNumber: 'ab12' });
    expect(data(await checkPurchase(w.ctx.purchaser, again)).duplicate).toMatchObject({ documentId: first.documentId, number: first.number, date: expect.any(String) });
    const second = data(await submitPurchase(w.ctx.purchaser, again));
    expect(second.alerts).toContain('purchase_duplicate');
    const [alert] = await alertsOf('purchase_duplicate');
    data(await act(w.ctx.admin, { alertId: alert.id, actionId: 'duplicate' }));
    expect((await docRow(second.documentId)).status).toBe('cancelled');
  });

  it('дубль без номера: тот же набор строк ±1 день; другая цена — не дубль; автор отменил — тревога закрылась', async () => {
    data(await submitPurchase(w.ctx.purchaser, await self()));
    w.setNow(new Date(T0.getTime() + DAY));
    expect(data(await checkPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 2, unit: 'мешок', pricePerUnit: 4001 }], receiptTotal: 200050 }))).duplicate ?? null).toBeNull();
    const dup = data(await submitPurchase(w.ctx.purchaser, await self()));
    expect(dup.alerts).toContain('purchase_duplicate');
    data(await cancelPurchase(w.ctx.purchaser, { documentId: dup.documentId, reason: 'дубль' }));
    expect((await alertsOf('purchase_duplicate'))[0].status).toBe('auto_closed');
  });

  it('«Дубль» у принятой закупки — подсказка «исправьте закупку», «Не дубль» закрывает', async () => {
    data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { invoiceNumber: 'X1' })));
    const second = data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { invoiceNumber: 'x1' })));
    await receive(second.documentId);
    const [alert] = await alertsOf('purchase_duplicate');
    const r = await act(w.ctx.admin, { alertId: alert.id, actionId: 'duplicate' });
    expect(r.ok ? null : r.error.messageKey).toBe('purchasing.duplicate.alreadyReceived');
    expect(data(await act(w.ctx.admin, { alertId: alert.id, actionId: 'not_duplicate' })).status).toBe('resolved');
  });
});

describe('задачи закупщику', () => {
  async function makeTasks() {
    return withTx((tx) => createTasks(tx, { now: T0 }, [
      { productId: w.products.rice, qty: 30, toLocationId: w.loc.rest1, origin: 'request' },
      { productId: w.products.milk, qty: 10, toLocationId: w.loc.rest1, origin: 'min_stock', urgent: true, urgentReason: 'банкет' },
    ]));
  }

  it('все закупщики видят, срочные первыми; взять / чужой взять — CONFLICT / отпустить; чужая роль — FORBIDDEN', async () => {
    const [rice, milk] = await makeTasks();
    expect(data(await listTasks(w.ctx.purchaser2, {})).map((t) => t.id)).toEqual([milk, rice]);
    data(await takeTask(w.ctx.purchaser, { taskId: rice }));
    const taken = data(await listTasks(w.ctx.purchaser2, {})).find((t) => t.id === rice)!;
    expect([taken.status, taken.takenBy?.userId]).toEqual(['in_progress', w.ctx.purchaser.actor.userId]);
    expect(code(await takeTask(w.ctx.purchaser2, { taskId: rice }))).toBe('CONFLICT');
    data(await releaseTask(w.ctx.purchaser, { taskId: rice }));
    expect(data(await listTasks(w.ctx.purchaser, {})).find((t) => t.id === rice)!.status).toBe('open');
    for (const r of [await listTasks(w.ctx.rest1, {}), await takeTask(w.ctx.rest1, { taskId: rice }), await releaseTask(w.ctx.rest1, { taskId: rice })]) {
      expect(code(r)).toBe('FORBIDDEN');
    }
  });

  it('купленное закрывает задачу, меньшее оставляет остаток; сверх 110% — нужна причина', async () => {
    const [rice] = await makeTasks();
    const line = (qty: number) => ({ productId: w.products.rice, qty, pricePerUnit: 4000, taskIds: [rice] });
    const r1 = data(await submitPurchase(w.ctx.purchaser2, await self(w.ctx.purchaser2, { lines: [line(20)], receiptTotal: 80000 })));
    expect((await docRow(r1.documentId)).withoutTask).toBe(false);
    let [task] = await getDb().select().from(purchaseTasks).where(eq(purchaseTasks.id, rice));
    expect([Number(task.purchasedQty), task.status]).toEqual([20, 'open']);
    expect(code(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [line(12)], receiptTotal: 48000 })))).toBe('VALIDATION');
    data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [line(10)], receiptTotal: 40000 })));
    [task] = await getDb().select().from(purchaseTasks).where(eq(purchaseTasks.id, rice));
    expect([Number(task.purchasedQty), task.status]).toEqual([30, 'done']);
  });

  it('отменяет админ с причиной; закупщик — FORBIDDEN', async () => {
    const [rice] = await makeTasks();
    expect(code(await cancelTask(w.ctx.purchaser, { taskId: rice, reason: 'не нужно' }))).toBe('FORBIDDEN');
    expect(code(await cancelTask(w.ctx.admin, { taskId: rice, reason: '' }))).toBe('VALIDATION');
    data(await cancelTask(w.ctx.admin, { taskId: rice, reason: 'не нужно' }));
    expect(data(await listTasks(w.ctx.purchaser, {})).map((t) => t.id)).not.toContain(rice);
  });
});

describe('исправление и отмена', () => {
  it('автор до приёмки — новая версия; чужой — FORBIDDEN; после приёмки у автора FORBIDDEN', async () => {
    const input = await self();
    const r = data(await submitPurchase(w.ctx.purchaser, input));
    const fixed = { ...input, lines: [{ productId: w.products.rice, qty: 49, pricePerUnit: 4000 }], receiptTotal: 196000 };
    expect(code(await correctPurchase(w.ctx.purchaser2, { documentId: r.documentId, purchase: fixed, reason: null }))).toBe('FORBIDDEN');
    expect(data(await correctPurchase(w.ctx.purchaser, { documentId: r.documentId, purchase: fixed, reason: null })).revision).toBe(2);
    expect(data(await getDocument(w.ctx.purchaser, { id: r.documentId })).revisions.length).toBeGreaterThan(0);
    await receive(r.documentId);
    expect(code(await correctPurchase(w.ctx.purchaser, { documentId: r.documentId, purchase: fixed, reason: null }))).toBe('FORBIDDEN');
    expect(code(await cancelPurchase(w.ctx.purchaser, { documentId: r.documentId, reason: 'x' }))).toBe('FORBIDDEN');
  });

  it('админ отменяет до приёмки; чужой закупщик — FORBIDDEN', async () => {
    const r = data(await submitPurchase(w.ctx.purchaser, await self()));
    expect(code(await cancelPurchase(w.ctx.purchaser2, { documentId: r.documentId, reason: 'x' }))).toBe('FORBIDDEN');
    data(await cancelPurchase(w.ctx.admin, { documentId: r.documentId, reason: 'ошибка' }));
    expect((await docRow(r.documentId)).status).toBe('cancelled');
  });
});

describe('главная, данные формы, цены, текст заказа', () => {
  it('главная: «Спросили» по тревоге, задачи, в пути; чужая роль — FORBIDDEN', async () => {
    data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { receiptTotal: 210000, totalMismatchReason: 'опечатка' })));
    const [alert] = await alertsOf('receipt_total_mismatch');
    data(await act(w.ctx.admin, { alertId: alert.id, actionId: 'ask_purchaser', comment: 'Почему?' }));
    const home = data(await getPurchaserHome(w.ctx.purchaser));
    expect([home.explanationsRequested.map((a) => a.id), home.inTransitCount, home.recent.length]).toEqual([[alert.id], 1, 1]);
    expect(code(await getPurchaserHome(w.ctx.rest1))).toBe('FORBIDDEN');
  });

  it('bootstrap: частые, прошлая и средняя (взвешенная) цена, прошлая закупка у поставщика; цены по товару', async () => {
    data(await submitPurchase(w.ctx.purchaser, await self()));
    w.setNow(new Date(T0.getTime() + DAY));
    data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 10, pricePerUnit: 4600 }], receiptTotal: 46000 })));
    const b = data(await getPurchaseBootstrap(w.ctx.purchaser));
    // (50 × 4000 + 10 × 4600) / 60 = 4100
    expect(b.priceRefs[w.products.rice]).toMatchObject({ lastPrice: 4600, avgPrice: 4100 });
    expect(b.frequentProductIds[0]).toBe(w.products.rice);
    expect(b.lastBySupplier[w.suppliers.marketSeller]).toEqual([expect.objectContaining({ productId: w.products.rice, qty: 10, pricePerUnit: 4600 })]);
    expect(b.products.length).toBeGreaterThan(0);
    const hist = data(await getPriceHistory(w.ctx.purchaser, { productId: w.products.rice }));
    expect(hist.map((h) => h.price)).toEqual([4600, 4000]);
    expect(code(await getPurchaseBootstrap(w.ctx.rest1))).toBe('FORBIDDEN');
    expect(code(await getPriceHistory(w.ctx.rest1, { productId: w.products.rice }))).toBe('FORBIDDEN');
  });

  it('текст заказа поставщику по образцу §8 на языке закупщика', async () => {
    const r = data(await submitPurchase(w.ctx.purchaser, order()));
    const text = data(await shareText(w.ctx.purchaser, { documentId: r.documentId })).text.split('\n');
    expect(text[0]).toMatch(new RegExp(`^Заказ № ${r.number} · .+`));
    expect(text[1]).toMatch(/^Доставка: 05\.12, утро → .+/);
    expect(text[2]).toMatch(/^— .+: 20 л$/);
    expect(code(await shareText(w.ctx.rest1, { documentId: r.documentId }))).toBe('FORBIDDEN');
  });
});

// D05: раскладка по задачам пишется в событие документа; отмена возвращает её, исправление — разницу.
describe('задачи при отмене и исправлении закупки (D05)', () => {
  const newTask = async (qty: number) =>
    (await withTx((tx) => createTasks(tx, w.ctx.admin, [{ productId: w.products.rice, qty, toLocationId: w.loc.rest1, origin: 'request' }])))[0];
  const taskState = async (id: Id) => {
    const [t] = await getDb().select().from(purchaseTasks).where(eq(purchaseTasks.id, id));
    return [Number(t.purchasedQty), t.status];
  };
  const line = (qty: number, taskIds: Id[] = []) => ({ productId: w.products.rice, qty, pricePerUnit: 4000, taskIds });

  it('отмена закупки, закрывшей задачу, → задача снова open с полным остатком и событием reopened', async () => {
    const task = await newTask(10);
    const r = data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [line(10, [task])], receiptTotal: 40000 })));
    expect(await taskState(task)).toEqual([10, 'done']);
    data(await cancelPurchase(w.ctx.purchaser, { documentId: r.documentId, reason: 'ошибка' }));
    expect(await taskState(task)).toEqual([0, 'open']);
    const events = await getDb().select().from(entityEvents).where(eq(entityEvents.entityId, task));
    const reopened = events.find((e) => e.kind === 'reopened');
    expect(reopened?.reason).toBe(`закупка № ${r.number} отменена`);
  });

  it('исправление закупки с 10 до 6 → у задачи остаток 4', async () => {
    const task = await newTask(10);
    const input = await self(w.ctx.purchaser, { lines: [line(10, [task])], receiptTotal: 40000 });
    const r = data(await submitPurchase(w.ctx.purchaser, input));
    data(await correctPurchase(w.ctx.purchaser, { documentId: r.documentId, reason: 'перевес',
      purchase: { ...input, idempotencyKey: randomUUID(), lines: [line(6, [task])], receiptTotal: 24000 } }));
    expect(await taskState(task)).toEqual([6, 'open']);
  });

  it('отмена дубля, который ничего не разложил, → задачи не меняются', async () => {
    const task = await newTask(10);
    data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [line(4, [task])], receiptTotal: 16000 })));
    const dup = data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [line(4)], receiptTotal: 16000 })));
    expect(dup.alerts).toContain('purchase_duplicate');
    data(await cancelPurchase(w.ctx.purchaser, { documentId: dup.documentId, reason: 'дубль' }));
    expect(await taskState(task)).toEqual([4, 'open']);
  });
});

describe('правки по ревью: фото, исправление, «Дубль»', () => {
  it('чужое, несуществующее или не закупочное фото → VALIDATION, а не сбой', async () => {
    const foreign = await fakePhoto(w.ctx.purchaser2, { purpose: 'receipt' });
    const suggestion = await fakePhoto(w.ctx.purchaser, { purpose: 'suggestion' });
    for (const fileId of [foreign, randomUUID(), suggestion]) {
      const r = await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { photos: [{ fileId, role: 'receipt' }] }));
      expect(r.ok ? null : r.error.fields).toEqual({ photos: 'purchasing.err.photoNotYours' });
    }
  });

  it('при исправлении сама закупка не участвует в прошлой и средней цене', async () => {
    data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 10, pricePerUnit: 4000 }], receiptTotal: 40000 })));
    w.setNow(new Date(T0.getTime() + DAY));
    const input = await self(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 10, pricePerUnit: 40000, priceConfirmed: true }], receiptTotal: 400000 });
    const r = data(await submitPurchase(w.ctx.purchaser, input));
    const again = await correctPurchase(w.ctx.purchaser, { documentId: r.documentId, reason: 'повтор',
      purchase: { ...input, lines: [{ ...input.lines[0], priceConfirmed: false }] } });
    expect(again.ok ? null : again.error.fields).toHaveProperty(['lines.0.priceConfirmed']);
  });

  it('«Дубль» отменяет закупку с читаемой причиной и возвращает задачам раскладку (listTasks)', async () => {
    const [task] = await withTx((tx) => createTasks(tx, w.ctx.admin, [{ productId: w.products.rice, qty: 8, toLocationId: w.loc.rest1, origin: 'request' }]));
    const first = data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser, { lines: [{ productId: w.products.rice, qty: 4, pricePerUnit: 4000 }], receiptTotal: 16000 })));
    const dup = data(await submitPurchase(w.ctx.purchaser, await self(w.ctx.purchaser,
      { lines: [{ productId: w.products.rice, qty: 4, pricePerUnit: 4000, taskIds: [task] }], receiptTotal: 16000 })));
    expect(dup.alerts).toContain('purchase_duplicate');
    const alert = (await alertsOf('purchase_duplicate')).find((a) => a.document?.id === dup.documentId)!;
    data(await act(w.ctx.admin, { alertId: alert.id, actionId: 'duplicate' }));
    expect(data(await listTasks(w.ctx.purchaser, {})).find((t) => t.id === task)).toMatchObject({ status: 'open', purchasedQty: 0 });
    const doc = data(await getDocument(w.ctx.admin, { id: dup.documentId }));
    expect(doc.events.find((e) => e.kind === 'cancelled')?.reason).toBe(`Дубль закупки № ${first.number}`);
  });
});
