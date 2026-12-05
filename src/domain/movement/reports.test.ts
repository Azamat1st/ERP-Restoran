// Отчёты таска 09 (§12): transfers, requests, my_requests, my_history — строки, фильтры, область, слепые входящие.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { runReport, type ReportId } from '@/domain/reports';
import { listTasks, submitPurchase } from '@/domain/purchasing';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { cancelRequest, correctTransfer, createRequest, getPickList, ship, type RequestLineInput, type ShipInput } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const DAY = { from: '2026-12-05', to: '2026-12-05' };
const key = () => randomUUID();
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });
const rows = async (ctx: Ctx, reportId: ReportId, filters: Record<string, unknown> = {}) =>
  data(await runReport(ctx, { reportId, filters: { period: DAY, ...filters } })).rows;

async function stock(locationId: Id, productId: Id, qty: number) {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asAdmin(locationId), { type: 'output', kind: null, status: 'posted', locationId, lines: [{ productId, qty }], idempotencyKey: key() });
    await postMovements(tx, { documentId: doc.id });
  });
}
const request = (ctx: Ctx, lines: RequestLineInput[], urgentReason: string | null = null) =>
  createRequest(ctx, { idempotencyKey: key(), lines, urgent: Boolean(urgentReason), urgentReason, note: null });
const shipInput = (over: Partial<ShipInput>): ShipInput => ({ idempotencyKey: key(), kind: 'by_request', requestId: null, toLocationId: w.loc.rest1, lines: [],
  reasonCode: null, reasonText: null, photoIds: [], carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false,
  clientCreatedAt: T0.toISOString(), ...over });
async function shipRequest(requestId: Id, qty?: Record<Id, number>) {
  const pick = data(await getPickList(w.ctx.warehouse, { requestId }));
  const lines = pick.lines.map((l) => ({ productId: l.productId, qty: qty?.[l.productId] ?? l.remaining, requestLineId: l.requestLineId }));
  return data(await ship(w.ctx.warehouse, shipInput({ requestId, toLocationId: pick.toLocation.id, lines })));
}

/** Закупщик купил молоко по задаче заявки — строка «куплено», задача закрыта вне movement. */
async function buyMilk(qty: number, taskIds: Id[]) {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  return data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId: w.loc.rest1,
    invoiceNumber: null, noReceipt: false, receiptTotal: qty * 1000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.milk, qty, pricePerUnit: 1000, taskIds }], photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() }));
}
const taskOf = async (number: number) => data(await listTasks(w.ctx.purchaser, {})).find((t) => t.requestNumber === number)!;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  await stock(w.loc.warehouse, w.products.rice, 100);
});

describe('transfers', () => {
  it('lists shipments with carrier, the «без подписи грузчика» filter and the point filter; admin only', async () => {
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    const signed = await shipRequest(r.requestId);
    const unsigned = data(await ship(w.ctx.warehouse, shipInput({ kind: 'without_request', toLocationId: w.loc.rest2, reasonText: 'на банкет',
      lines: [{ productId: w.products.rice, qty: 5 }], carrier: { unsignedReason: 'грузчик на больничном' } })));
    const all = await rows(w.ctx.admin, 'transfers');
    expect(all.map((x) => x.number).sort()).toEqual([signed.number, unsigned.number].sort());
    const first = all.find((x) => x.number === signed.number)!;
    expect(first).toMatchObject({ kind: 'by_request', lineCount: 1, unsigned: 'false', status: 'in_transit', doc: { href: `/doc/${signed.documentId}` } });
    expect(String(first.carrier)).toMatch(/PIN/);
    const flagged = await rows(w.ctx.admin, 'transfers', { unsigned: '1' });
    expect(flagged.map((x) => x.number)).toEqual([unsigned.number]);
    expect(flagged[0]).toMatchObject({ unsigned: 'true', reason: 'на банкет', carrier: null });
    expect((await rows(w.ctx.admin, 'transfers', { location: w.loc.rest2 })).map((x) => x.number)).toEqual([unsigned.number]);
    expect(code(await runReport(w.ctx.rest1, { reportId: 'transfers', filters: { period: DAY } }))).toBe('FORBIDDEN');
  });
});

describe('requests', () => {
  it('one row per request line with the request status and line state from the lines; filters by status, point and product', async () => {
    const r1 = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }, { productId: w.products.milk, qty: 4 }], 'банкет'));
    await shipRequest(r1.requestId, { [w.products.rice]: 6 });
    const r2 = data(await request(w.ctx.rest2, [{ productId: w.products.rice, qty: 3 }]));
    expect(code(await cancelRequest(w.ctx.rest2, { requestId: r2.requestId, reason: null }))).toBe('OK');
    const all = await rows(w.ctx.admin, 'requests');
    expect(all).toHaveLength(3);
    const rice = all.find((x) => x.number === r1.number && x.qty === 10)!;
    expect(rice).toMatchObject({ status: 'in_progress', shipped: 6, unit: 'kg', urgent: 'банкет', lineState: 'in_transit' });
    expect(typeof rice.source).toBe('string');
    expect(all.find((x) => x.number === r1.number && x.qty === 4)).toMatchObject({ source: null, shipped: 0, lineState: 'at_purchaser' });
    expect(all.find((x) => x.number === r2.number)).toMatchObject({ status: 'cancelled', lineState: 'closed' });
    expect((await rows(w.ctx.admin, 'requests', { status: 'in_progress' })).map((x) => x.number)).toEqual([r1.number, r1.number]);
    expect((await rows(w.ctx.admin, 'requests', { status: 'cancelled' })).map((x) => x.number)).toEqual([r2.number]);
    expect((await rows(w.ctx.admin, 'requests', { location: w.loc.rest2 })).map((x) => x.number)).toEqual([r2.number]);
    expect(await rows(w.ctx.admin, 'requests', { product: w.products.milk })).toHaveLength(1);
    expect(code(await runReport(w.ctx.rest1, { reportId: 'requests', filters: { period: DAY } }))).toBe('FORBIDDEN');
  });
});

describe('my_requests', () => {
  it('shows only the author\'s own requests; status «done» comes from the purchase, not the stored column', async () => {
    const mine = data(await request(w.ctx.rest1, [{ productId: w.products.milk, qty: 4 }]));
    const other = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 2 }]));
    const foreign = data(await request(w.ctx.rest2, [{ productId: w.products.rice, qty: 1 }]));
    await buyMilk(4, [(await taskOf(mine.number)).id]);
    const own = await rows(w.ctx.rest1, 'my_requests');
    expect(own.map((x) => x.number).sort()).toEqual([mine.number, other.number].sort());
    expect(own.find((x) => x.number === mine.number)).toMatchObject({ status: 'done', progress: '1 / 1', lineCount: 1, urgent: 'false' });
    expect(own.find((x) => x.number === other.number)).toMatchObject({ status: 'submitted', progress: '0 / 1' });
    expect((await rows(w.ctx.rest1, 'my_requests', { status: 'done' })).map((x) => x.number)).toEqual([mine.number]);
    expect((await rows(w.ctx.rest2, 'my_requests')).map((x) => x.number)).toEqual([foreign.number]);
  });
});

describe('my_history', () => {
  it('a point sees documents of its own point only; a never-accepted incoming goes blind (no revision mark) while the sender sees it', async () => {
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    const incoming = await shipRequest(r.requestId);
    expect(code(await correctTransfer(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: incoming.documentId, expectedRevision: 1, lines: [{ productId: w.products.rice, qty: 9 }], reason: 'пересчитали' }))).toBe('OK');
    const foreign = data(await ship(w.ctx.warehouse, shipInput({ kind: 'without_request', toLocationId: w.loc.rest2, reasonText: 'на банкет',
      lines: [{ productId: w.products.rice, qty: 2 }] })));
    const purchase = await buyMilk(3, []);
    const own = await rows(w.ctx.rest1, 'my_history');
    expect(own.map((x) => x.number).sort()).toEqual([incoming.number, purchase.number].sort());
    const blind = own.find((x) => x.documentId === incoming.documentId)!;
    expect(blind).toMatchObject({ docType: 'transfer', status: 'in_transit', blind: true, doc: { href: `/doc/${incoming.documentId}` } });
    expect(blind.flags).not.toContain('revised');
    expect(String(blind.route)).toContain('→');
    const sender = (await rows(w.ctx.warehouse, 'my_history')).find((x) => x.documentId === incoming.documentId)!;
    expect(sender).toMatchObject({ blind: false });
    expect(sender.flags).toContain('revised');
    expect((await rows(w.ctx.rest1, 'my_history', { docType: 'purchase' })).map((x) => x.number)).toEqual([purchase.number]);
    expect((await rows(w.ctx.rest2, 'my_history')).map((x) => x.number)).toEqual([foreign.number]);
    expect(code(await runReport(w.ctx.admin, { reportId: 'my_history', filters: { period: DAY } }))).toBe('FORBIDDEN');
  });

  it('a purchaser sees only the documents they authored', async () => {
    const mine = await buyMilk(3, []);
    const photo = await fakePhoto(w.ctx.purchaser2, { purpose: 'receipt' });
    data(await submitPurchase(w.ctx.purchaser2, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId: w.loc.rest1,
      invoiceNumber: null, noReceipt: false, receiptTotal: 2000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.milk, qty: 2, pricePerUnit: 1000 }], photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() }));
    expect((await rows(w.ctx.purchaser, 'my_history')).map((x) => x.documentId)).toEqual([mine.documentId]);
  });
});
