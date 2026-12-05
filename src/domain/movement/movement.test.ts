import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { listAlerts, listNotifications } from '@/domain/alerts';
import { setLocationActive, setMinStock, updateLocation } from '@/domain/catalog';
import { createDocument, getBalance, getBalances, getDocument, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { listTasks } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet, getIncomingComparison } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World, deactivateRestWorker } from '@/testkit';
import {
  cancelRequest, cancelTransfer, closeRequestRemainder, correctTransfer, createRequest, getLocationHome, getPickList, getRequest, ship,
  type RequestLineInput, type ShipInput,
} from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const MIN = 60_000;
type R = { ok: boolean; error?: { code: string; fields?: Record<string, string>; meta?: Record<string, unknown> } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const key = () => randomUUID();
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });
const balance = (locationId: Id, productId: Id) => withTx(async (tx) => (await getBalance(tx, { locationId, productId })).qty);

/** Приход на точку выпуском — так в тестах появляется остаток склада. */
async function stock(locationId: Id, productId: Id, qty: number) {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asAdmin(locationId), { type: 'output', kind: null, status: 'posted', locationId, lines: [{ productId, qty }], idempotencyKey: key() });
    await postMovements(tx, { documentId: doc.id });
  });
}

const request = (ctx: Ctx, lines: RequestLineInput[], extra: { urgent?: boolean; urgentReason?: string | null } = {}) =>
  createRequest(ctx, { idempotencyKey: key(), lines, urgent: false, urgentReason: null, note: null, ...extra });

function shipInput(over: Partial<ShipInput>): ShipInput {
  return { idempotencyKey: key(), kind: 'by_request', requestId: null, toLocationId: w.loc.rest1, lines: [], reasonCode: null, reasonText: null, photoIds: [],
    carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: T0.toISOString(), ...over };
}

/** Отгрузка склада по заявке: собрано = qty по товару (по умолчанию остаток заявки). */
async function shipRequest(requestId: Id, qty?: Record<Id, number>, over: Partial<ShipInput> = {}) {
  const pick = data(await getPickList(w.ctx.warehouse, { requestId }));
  const lines = pick.lines.map((l) => ({ productId: l.productId, qty: qty?.[l.productId] ?? l.remaining, requestLineId: l.requestLineId }));
  return ship(w.ctx.warehouse, shipInput({ requestId, toLocationId: pick.toLocation.id, lines, ...over }));
}

const withoutRequest = (qty: number, over: Partial<ShipInput> = {}) => ship(w.ctx.warehouse, shipInput({
  kind: 'without_request', lines: [{ productId: w.products.rice, qty }], reasonText: 'на банкет', ...over }));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
});

describe('createRequest', () => {
  it('routes each line to its supply point and the rest to the purchaser with «куда» = own point; idempotent', async () => {
    const input = { idempotencyKey: key(), lines: [{ productId: w.products.rice, qty: 2, unit: 'мешок' }, { productId: w.products.lambMeat, qty: 5 },
      { productId: w.products.milk, qty: 10 }], urgent: true, urgentReason: 'банкет', note: 'к вечеру' };
    const res = await createRequest(w.ctx.rest1, input);
    const created = data(res);
    expect(created.routes).toHaveLength(3);
    expect(created.routes).toEqual(expect.arrayContaining([
      { source: expect.objectContaining({ kind: 'location', id: w.loc.warehouse }), lineCount: 1 },
      { source: expect.objectContaining({ kind: 'location', id: w.loc.cex }), lineCount: 1 },
      { source: { kind: 'purchaser' }, lineCount: 1 },
    ]));
    const tasks = data(await listTasks(w.ctx.purchaser, {}));
    expect(tasks).toEqual([expect.objectContaining({ productId: w.products.milk, qty: 10, toLocationId: w.loc.rest1, origin: 'request', urgent: true,
      requestNumber: created.number })]);
    const view = data(await getRequest(w.ctx.rest1, { requestId: created.requestId }));
    expect(view.status).toBe('submitted');
    expect(view.lines.find((l) => l.productId === w.products.rice)).toMatchObject({ qty: 50, state: 'waiting' }); // 2 мешка × 25 кг
    expect(view.lines.find((l) => l.productId === w.products.milk)).toMatchObject({ state: 'at_purchaser', source: { kind: 'purchaser' } });

    const again = await createRequest(w.ctx.rest1, input);
    expect(again).toMatchObject({ ok: true, replayed: true, data: { requestId: created.requestId } });
    expect(data(await listTasks(w.ctx.purchaser, {}))).toHaveLength(1);
    expect(code(await createRequest(w.ctx.rest2, input))).toBe('CONFLICT');
  });

  it('a line whose supply point is the requesting point goes to the purchaser', async () => {
    const created = data(await request(w.ctx.warehouse, [{ productId: w.products.rice, qty: 30 }]));
    expect(created.routes).toEqual([{ source: { kind: 'purchaser' }, lineCount: 1 }]);
    expect(data(await listTasks(w.ctx.purchaser, {}))).toEqual([expect.objectContaining({ toLocationId: w.loc.warehouse, qty: 30 })]);
  });

  it('«Срочно» needs a reason; a foreign role and an admin without a point are refused; admin acts for a point', async () => {
    const noReason = await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 1 }], { urgent: true, urgentReason: null });
    expect(noReason.ok ? null : noReason.error.fields).toHaveProperty('urgentReason');
    expect(code(await request(w.ctx.purchaser, [{ productId: w.products.rice, qty: 1 }]))).toBe('FORBIDDEN');
    expect(code(await request(w.ctx.admin, [{ productId: w.products.rice, qty: 1 }]))).toBe('FORBIDDEN');
    expect(code(await request(asAdmin(w.loc.rest1), [{ productId: w.products.rice, qty: 1 }]))).toBe('OK');
  });
});

describe('to pick and pick list', () => {
  it('a source sees only its own lines, urgent first, then oldest; the pick list shows requested, shipped, remaining, book', async () => {
    await stock(w.loc.warehouse, w.products.rice, 40);
    const r1 = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }, { productId: w.products.lambMeat, qty: 3 }]));
    w.setNow(new Date(T0.getTime() + MIN));
    const r2 = data(await request(w.ctx.rest2, [{ productId: w.products.rice, qty: 5 }]));
    w.setNow(new Date(T0.getTime() + 2 * MIN));
    const r3 = data(await request(w.ctx.market, [{ productId: w.products.rice, qty: 1 }], { urgent: true, urgentReason: 'гости' }));

    const home = data(await getLocationHome(w.ctx.warehouse));
    expect(home.toPick.map((t) => t.number)).toEqual([r3.number, r1.number, r2.number]);
    expect(home.toPick.find((t) => t.requestId === r1.requestId)?.lineCount).toBe(1);
    expect(data(await getLocationHome(w.ctx.cex)).toPick.map((t) => t.requestId)).toEqual([r1.requestId]);

    const pick = data(await getPickList(w.ctx.warehouse, { requestId: r1.requestId }));
    expect(pick.lines).toEqual([expect.objectContaining({ productId: w.products.rice, requested: 10, shipped: 0, remaining: 10, bookBalance: 40 })]);
    expect(pick.workers.map((x) => x.id)).toContain(w.workers.loader.id);
    expect(code(await getPickList(w.ctx.rest2, { requestId: r1.requestId }))).toBe('FORBIDDEN');
    expect(code(await getPickList(w.ctx.cex, { requestId: r2.requestId }))).toBe('FORBIDDEN');
  });
});

describe('ship by request', () => {
  it('a wrong PIN writes nothing; the right PIN → «в пути», source balance down, request updated, author notified', async () => {
    await stock(w.loc.warehouse, w.products.rice, 40);
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    const bad = await shipRequest(r.requestId, undefined, { carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin === '0000' ? '1111' : '0000' } });
    expect(code(bad)).toBe('PIN_INVALID');
    expect(bad.ok ? 0 : Number(bad.error.meta?.attemptsLeft)).toBe(4);
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(40);

    const done = data(await shipRequest(r.requestId));
    const doc = data(await getDocument(w.ctx.admin, { id: done.documentId }));
    expect(doc).toMatchObject({ type: 'transfer', kind: 'by_request', status: 'in_transit', carrier: { workerName: 'Грузчик 1' } });
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(30);
    const view = data(await getRequest(w.ctx.rest1, { requestId: r.requestId }));
    expect(view.lines[0]).toMatchObject({ shippedQty: null, state: 'in_transit' }); // слепая приёмка: «в пути» без количества (§4)
    expect(view.status).toBe('done');
    const notes = data(await listNotifications(w.ctx.rest1, {})).items;
    expect(notes.map((n) => n.kind)).toContain('request_progress');
  });

  it('picked less → a shortage task to the source; the line stays open on the remainder; «Закрыть остаток» with a reason', async () => {
    await stock(w.loc.warehouse, w.products.rice, 6);
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    const shipped = data(await shipRequest(r.requestId, { [w.products.rice]: 6 }));
    expect(shipped.tasksCreated).toBe(1);
    expect(data(await listTasks(w.ctx.purchaser, {}))).toEqual([expect.objectContaining({ origin: 'shortage', toLocationId: w.loc.warehouse, qty: 4 })]);
    const view = data(await getRequest(w.ctx.rest1, { requestId: r.requestId }));
    expect(view.status).toBe('in_progress');
    expect(data(await getPickList(w.ctx.warehouse, { requestId: r.requestId })).lines[0]).toMatchObject({ shipped: 6, remaining: 4 });

    expect(code(await closeRequestRemainder(w.ctx.rest2, { requestId: r.requestId, reason: 'не нужно' }))).toBe('FORBIDDEN');
    expect(code(await closeRequestRemainder(w.ctx.warehouse, { requestId: r.requestId, reason: '' }))).toBe('VALIDATION');
    expect(code(await closeRequestRemainder(w.ctx.warehouse, { requestId: r.requestId, reason: 'нет на складе' }))).toBe('OK');
    expect(data(await getRequest(w.ctx.rest1, { requestId: r.requestId })).status).toBe('closed');
    expect(data(await getLocationHome(w.ctx.warehouse)).toPick).toEqual([]);
  });

  it('«Кто везёт»: without a loader — a reason and the «unsigned» mark; a point without workers writes the carrier as text', async () => {
    await stock(w.loc.warehouse, w.products.rice, 40);
    expect(code(await withoutRequest(1, { carrier: { text: 'Алишер' } }))).toBe('VALIDATION');
    expect(code(await withoutRequest(1, { carrier: { unsignedReason: '' } }))).toBe('VALIDATION');
    const unsigned = data(await withoutRequest(1, { carrier: { unsignedReason: 'нет на смене' } }));
    expect(data(await getDocument(w.ctx.admin, { id: unsigned.documentId })).carrier).toEqual({ unsignedReason: 'нет на смене' });

    const fromRest = (carrier: ShipInput['carrier']) => ship(w.ctx.rest1, shipInput({ kind: 'without_request', toLocationId: w.loc.rest2,
      lines: [{ productId: w.products.rice, qty: 1 }], reasonText: 'попросили', carrier }));
    expect(code(await fromRest({ workerId: w.workers.loader.id, pin: w.workers.loader.pin }))).toBe('VALIDATION');
    const text = data(await fromRest({ text: 'водитель Алишер' }));
    expect(data(await getDocument(w.ctx.admin, { id: text.documentId })).carrier).toEqual({ text: 'водитель Алишер' });
  });

  it('overdraft needs confirmation; the negative balance is marked', async () => {
    await stock(w.loc.warehouse, w.products.rice, 10);
    const res = await withoutRequest(12);
    expect(code(res)).toBe('VALIDATION');
    expect(res.ok ? null : res.error.meta?.overdraft).toEqual([expect.objectContaining({ productId: w.products.rice, book: 10, shipping: 12 })]);
    expect(code(await withoutRequest(12, { overdraftConfirmed: true }))).toBe('OK');
    const rows = data(await getBalances(w.ctx.warehouse, { locationId: w.loc.warehouse }));
    expect(rows.find((b) => b.productId === w.products.rice)).toMatchObject({ qty: -2, negative: true });
  });
});

describe('without request and return', () => {
  it('without request: a reason of 3+ characters and an alert to admins with the sender responsible', async () => {
    await stock(w.loc.warehouse, w.products.rice, 10);
    expect(code(await withoutRequest(1, { reasonText: 'ab' }))).toBe('VALIDATION');
    const res = data(await withoutRequest(1));
    const alerts = data(await listAlerts(w.ctx.admin, { type: ['transfer_without_request'] })).items;
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ document: { id: res.documentId }, responsible: { userId: w.ctx.warehouse.actor.userId } });
    expect(alerts[0].actions.map((a) => a.id)).toEqual(expect.arrayContaining(['accepted', 'ask']));
  });

  it('return to the warehouse: spoiled needs a photo; only to a warehouse; the warehouse awaits it', async () => {
    const ret = (over: Partial<ShipInput>) => ship(w.ctx.rest1, shipInput({ kind: 'return', toLocationId: w.loc.warehouse, carrier: { text: 'водитель' },
      lines: [{ productId: w.products.rice, qty: 2 }], reasonCode: 'spoiled', ...over }));
    expect(code(await ret({}))).toBe('VALIDATION');
    const photo = await fakePhoto(w.ctx.rest1, { purpose: 'damage' });
    expect(code(await ret({ photoIds: [photo], toLocationId: w.loc.cex }))).toBe('VALIDATION');
    expect(code(await ret({ reasonCode: null, photoIds: [photo] }))).toBe('VALIDATION');
    const ok = data(await ret({ photoIds: [photo] }));
    expect(data(await getDocument(w.ctx.admin, { id: ok.documentId }))).toMatchObject({ kind: 'return', reasonCode: 'spoiled' });
    expect(data(await getLocationHome(w.ctx.warehouse)).awaiting.map((a) => a.documentId)).toContain(ok.documentId);
    expect(code(await ret({ reasonCode: 'excess', photoIds: [] }))).toBe('OK');
  });
});

describe('correct and cancel a shipment', () => {
  it('the author corrects and cancels before receipt; others cannot; the request follows', async () => {
    await stock(w.loc.warehouse, w.products.rice, 40);
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    const doc = data(await shipRequest(r.requestId));
    const fix = { idempotencyKey: key(), documentId: doc.documentId, expectedRevision: 1, lines: [{ productId: w.products.rice, qty: 8 }], reason: null };
    expect(code(await correctTransfer(w.ctx.cex, fix))).toBe('FORBIDDEN');
    expect(data(await correctTransfer(w.ctx.warehouse, fix)).revision).toBe(2);
    expect(await correctTransfer(w.ctx.warehouse, fix)).toMatchObject({ ok: true, data: { revision: 2 }, replayed: true }); // тот же ключ — повтор
    const stale = await correctTransfer(w.ctx.warehouse, { ...fix, idempotencyKey: key(), lines: [{ productId: w.products.rice, qty: 7 }] });
    expect(stale).toMatchObject({ ok: false, error: { code: 'CONFLICT', messageKey: 'receiving.err.staleRevision' } });
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(32);
    expect(data(await getRequest(w.ctx.warehouse, { requestId: r.requestId })).lines[0].shippedQty).toBe(8);
    expect(code(await cancelTransfer(w.ctx.cex, { documentId: doc.documentId, reason: 'ошибка' }))).toBe('FORBIDDEN');
    expect(code(await cancelTransfer(w.ctx.warehouse, { documentId: doc.documentId, reason: 'ошибка' }))).toBe('OK');
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(40);
    expect(data(await getRequest(w.ctx.rest1, { requestId: r.requestId })).lines[0]).toMatchObject({ shippedQty: 0, state: 'waiting' });
  });

  it('after receipt only an admin corrects, with a reason, and the reconciliation is recomputed', async () => {
    await stock(w.loc.warehouse, w.products.rice, 40);
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    const doc = data(await shipRequest(r.requestId));
    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId: doc.documentId }));
    data(await confirmReceipt(w.ctx.rest1, { idempotencyKey: key(), documentId: doc.documentId, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 10 })) }));
    const fix = (reason: string | null) => ({ idempotencyKey: key(), documentId: doc.documentId, expectedRevision: 1, lines: [{ productId: w.products.rice, qty: 12 }], reason });
    expect(code(await correctTransfer(w.ctx.warehouse, fix('пересчёт')))).toBe('FORBIDDEN');
    expect(code(await correctTransfer(w.ctx.admin, fix(null)))).toBe('VALIDATION');
    expect(code(await correctTransfer(w.ctx.admin, fix('отгрузили 12')))).toBe('OK');
    expect(data(await getIncomingComparison(w.ctx.admin, { documentId: doc.documentId }))?.status).toBe('discrepancy');
    expect(code(await cancelTransfer(w.ctx.admin, { documentId: doc.documentId, reason: 'ошибка' }))).toBe('CONFLICT');
  });
});

describe('blind receiving on the request side (§4, D06)', () => {
  it('the requester gets no shipped quantity in transit and during the recount window; the source and the admin do; after the window it shows', async () => {
    await stock(w.loc.warehouse, w.products.rice, 40);
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    const doc = data(await shipRequest(r.requestId, { [w.products.rice]: 8 }));
    const view = async (ctx: Ctx) => data(await getRequest(ctx, { requestId: r.requestId }));
    const mine = await view(w.ctx.rest1);
    expect(mine.lines[0]).toMatchObject({ shippedQty: null, state: 'in_transit' });
    expect(JSON.stringify(mine)).not.toContain('"shippedQty":8');
    expect((await view(w.ctx.warehouse)).lines[0].shippedQty).toBe(8);
    expect((await view(w.ctx.admin)).lines[0].shippedQty).toBe(8);

    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId: doc.documentId }));
    data(await confirmReceipt(w.ctx.rest1, { idempotencyKey: key(), documentId: doc.documentId, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 5 })) }));
    expect((await view(w.ctx.rest1)).lines[0].shippedQty).toBeNull(); // расходится, пересчёт ещё доступен сегодня (D06)
    w.setNow(new Date(T0.getTime() + 24 * 60 * MIN));
    expect((await view(w.ctx.rest1)).lines[0].shippedQty).toBe(8);
  });
});

describe('FORBIDDEN for a foreign point and a foreign role', () => {
  it('getRequest refuses a foreign point and a foreign role', async () => {
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    expect(code(await getRequest(w.ctx.rest2, { requestId: r.requestId }))).toBe('FORBIDDEN');
    expect(code(await getRequest(w.ctx.cex, { requestId: r.requestId }))).toBe('FORBIDDEN');
    expect(code(await getRequest(w.ctx.purchaser, { requestId: r.requestId }))).toBe('FORBIDDEN');
  });

  it('ship refuses a foreign role and a foreign point; nothing is written', async () => {
    await stock(w.loc.warehouse, w.products.rice, 40);
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    const pick = data(await getPickList(w.ctx.warehouse, { requestId: r.requestId }));
    const lines = pick.lines.map((l) => ({ productId: l.productId, qty: l.remaining, requestLineId: l.requestLineId }));
    const byRequest = () => shipInput({ requestId: r.requestId, toLocationId: w.loc.rest1, lines });
    expect(code(await ship(w.ctx.purchaser, byRequest()))).toBe('FORBIDDEN');
    expect(code(await ship(w.ctx.purchaser, shipInput({ kind: 'without_request', lines: [{ productId: w.products.rice, qty: 1 }], reasonText: 'на банкет' })))).toBe('FORBIDDEN');
    expect(code(await ship(w.ctx.cex, byRequest()))).toBe('FORBIDDEN');
    expect(code(await ship(w.ctx.rest2, byRequest()))).toBe('FORBIDDEN');
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(40);
    expect(data(await getRequest(w.ctx.warehouse, { requestId: r.requestId })).lines[0].shippedQty).toBe(0);
  });
});

describe('«Закрыть остаток» (история 64)', () => {
  it('a source closes only what it still owes; the author point closes the whole remainder', async () => {
    await stock(w.loc.warehouse, w.products.rice, 6);
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }, { productId: w.products.lambMeat, qty: 5 },
      { productId: w.products.milk, qty: 3 }]));
    data(await shipRequest(r.requestId, { [w.products.rice]: 6 }));
    expect(data(await listTasks(w.ctx.purchaser, {})).map((t) => t.origin).sort()).toEqual(['request', 'shortage']);
    const stateOf = (v: { lines: { productId: Id; state: string }[] }, productId: Id) => v.lines.find((l) => l.productId === productId)!.state;

    expect(code(await closeRequestRemainder(w.ctx.warehouse, { requestId: r.requestId, reason: '' }))).toBe('VALIDATION');
    expect(code(await closeRequestRemainder(w.ctx.warehouse, { requestId: r.requestId, reason: 'нет на складе' }))).toBe('OK');
    const afterSource = data(await getRequest(w.ctx.admin, { requestId: r.requestId }));
    expect(afterSource.status).toBe('in_progress');
    expect(stateOf(afterSource, w.products.lambMeat)).toBe('waiting');
    expect(stateOf(afterSource, w.products.milk)).toBe('at_purchaser');
    expect(data(await listTasks(w.ctx.purchaser, {})).map((t) => t.origin)).toEqual(['request']);
    expect(data(await getLocationHome(w.ctx.warehouse)).toPick).toEqual([]);
    expect(code(await getPickList(w.ctx.warehouse, { requestId: r.requestId }))).toBe('CONFLICT');
    expect(data(await getLocationHome(w.ctx.cex)).toPick).toHaveLength(1);

    expect(code(await closeRequestRemainder(w.ctx.rest1, { requestId: r.requestId, reason: 'уже не нужно' }))).toBe('OK');
    const afterAuthor = data(await getRequest(w.ctx.admin, { requestId: r.requestId }));
    expect(afterAuthor).toMatchObject({ status: 'closed', closedReason: 'уже не нужно' });
    expect([stateOf(afterAuthor, w.products.lambMeat), stateOf(afterAuthor, w.products.milk)]).toEqual(['closed', 'closed']);
    expect(data(await listTasks(w.ctx.purchaser, {}))).toEqual([]);
    expect(data(await getLocationHome(w.ctx.cex)).toPick).toEqual([]);
  });
});

describe('ensureMinStockTask', () => {
  it('below the minimum → one task up to the pack size, no duplicates', async () => {
    data(await setMinStock(w.ctx.admin, { productId: w.products.rice, locationId: w.loc.warehouse, minQty: 30 }));
    await stock(w.loc.warehouse, w.products.rice, 40);
    data(await withoutRequest(20));
    const minTasks = async () => data(await listTasks(w.ctx.purchaser, {})).filter((t) => t.origin === 'min_stock');
    expect(await minTasks()).toEqual([expect.objectContaining({ productId: w.products.rice, toLocationId: w.loc.warehouse, qty: 25 })]); // 30 − 20 = 10 → мешок 25
    data(await withoutRequest(5));
    expect(await minTasks()).toHaveLength(1);
  });
});

describe('location checks in catalog', () => {
  it('the type is locked after the first movement; disabling waits for documents in transit', async () => {
    expect(code(await updateLocation(w.ctx.admin, { id: w.loc.warehouse, type: 'cex' }))).toBe('OK');
    expect(code(await updateLocation(w.ctx.admin, { id: w.loc.warehouse, type: 'warehouse' }))).toBe('OK');
    await stock(w.loc.warehouse, w.products.rice, 10);
    const locked = await updateLocation(w.ctx.admin, { id: w.loc.warehouse, type: 'cex' });
    expect(code(locked)).toBe('CONFLICT');
    expect(code(await updateLocation(w.ctx.admin, { id: w.loc.warehouse, name: 'Склад [демо]' }))).toBe('OK');

    data(await withoutRequest(1, { toLocationId: w.loc.rest2 }));
    for (const id of [w.loc.rest2, w.loc.warehouse]) {
      const res = await setLocationActive(w.ctx.admin, { id, active: false });
      expect(res.ok ? null : res.error).toMatchObject({ code: 'CONFLICT', meta: { inTransit: 1 } });
    }
    expect(code(await setLocationActive(w.ctx.admin, { id: w.loc.market, active: false }))).toBe('OK');
  });
});

describe('location home and request cancel', () => {
  it('home per role: empty is quiet; «Мои заявки» with statuses; a purchaser has no point home', async () => {
    const empty = data(await getLocationHome(w.ctx.rest1));
    expect(empty).toMatchObject({ awaiting: [], toPick: [], myRequests: [], location: { id: w.loc.rest1 } });
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 3 }]));
    expect(data(await getLocationHome(w.ctx.rest1)).myRequests).toEqual([expect.objectContaining({ requestId: r.requestId, status: 'submitted' })]);
    expect(code(await getLocationHome(w.ctx.purchaser))).toBe('FORBIDDEN');
    expect(code(await getLocationHome(w.ctx.admin))).toBe('FORBIDDEN');
  });

  it('a request is cancelled while nothing is shipped or bought, not after; by its point only', async () => {
    await stock(w.loc.warehouse, w.products.rice, 40);
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }, { productId: w.products.milk, qty: 2 }]));
    expect(code(await cancelRequest(w.ctx.rest2, { requestId: r.requestId, reason: null }))).toBe('FORBIDDEN');
    expect(code(await cancelRequest(w.ctx.rest1, { requestId: r.requestId, reason: null }))).toBe('OK');
    expect(data(await getRequest(w.ctx.rest1, { requestId: r.requestId })).status).toBe('cancelled');

    const r2 = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    data(await shipRequest(r2.requestId, { [w.products.rice]: 5 }));
    expect(code(await cancelRequest(w.ctx.rest1, { requestId: r2.requestId, reason: null }))).toBe('CONFLICT');
  });

  it('an admin acting for the warehouse ships with the «выполнил админ» mark', async () => {
    await stock(w.loc.warehouse, w.products.rice, 10);
    const res = data(await ship(asAdmin(w.loc.warehouse), shipInput({ kind: 'without_request', lines: [{ productId: w.products.rice, qty: 1 }], reasonText: 'на банкет' })));
    expect(data(await getDocument(w.ctx.admin, { id: res.documentId })).performedByAdmin).toBe(true);
    expect(code(await ship(w.ctx.admin, shipInput({ kind: 'without_request', lines: [{ productId: w.products.rice, qty: 1 }], reasonText: 'на банкет' })))).toBe('FORBIDDEN');
  });
});
