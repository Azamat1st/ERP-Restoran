// Выдача под PIN, выпуск, списание, возврат поставщику, отмена в окне (§10, §7; истории 66, 68–71, 76).
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { setMinStock } from '@/domain/catalog';
import { setWorkerActive } from '@/domain/identity';
import { createDocument, getBalance, getDocument, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { cancelPurchase, listTasks, submitPurchase } from '@/domain/purchasing';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { cancelRecent } from './cancelRecent';
import { issueToWorker } from './issue';
import { recordOutput } from './output';
import { returnToSupplier } from './supplierReturn';
import { listSupplierPurchases } from './supplierPurchases';
import type { IssueInput, SupplierReturnInput, WriteOffInput } from './types';
import { writeOff } from './writeOff';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const MIN = 60_000;
type R = { ok: boolean; replayed?: boolean; error?: { code: string; messageKey?: string; fields?: Record<string, string>; meta?: Record<string, unknown> } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.code);
const errOf = (r: R) => r.error;
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const key = () => randomUUID();
const asAdmin = (locationId: Id | null): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });
const balance = (locationId: Id, productId: Id) => withTx(async (tx) => (await getBalance(tx, { locationId, productId })).qty);
const docCount = (type: string) => withTx(async (tx) => Number(((await tx.execute(sql`SELECT count(*)::int AS n FROM documents WHERE type = ${type}`)).rows[0] as { n: number }).n));
const wrongPin = (pin: string) => (pin === '0000' ? '1111' : '0000');
const at = (minutes: number) => w.setNow(new Date(T0.getTime() + minutes * MIN));

/** Приход на точку выпуском, записанным напрямую через ledger, — так в тестах появляется остаток. */
async function stock(locationId: Id, productId: Id, qty: number) {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asAdmin(locationId), { type: 'output', kind: null, status: 'posted', locationId, lines: [{ productId, qty }], idempotencyKey: key() });
    await postMovements(tx, { documentId: doc.id });
  });
}

const worker = () => w.workers.cexWorkers[0];
const issueInput = (over: Partial<IssueInput> = {}): IssueInput => ({ idempotencyKey: key(), workerId: worker().id, pin: worker().pin,
  lines: [{ productId: w.products.lambMeat, qty: 4 }], overdraftConfirmed: false, clientCreatedAt: T0.toISOString(), ...over });
const writeOffInput = async (ctx: Ctx, over: Partial<WriteOffInput> = {}): Promise<WriteOffInput> => ({ idempotencyKey: key(),
  lines: [{ productId: w.products.rice, qty: 3 }], reasonCode: 'spoiled', reasonText: null, photoIds: [await fakePhoto(ctx, { purpose: 'damage' })],
  overdraftConfirmed: false, clientCreatedAt: T0.toISOString(), ...over });
const returnInput = async (ctx: Ctx, over: Partial<SupplierReturnInput> = {}): Promise<SupplierReturnInput> => ({ idempotencyKey: key(),
  supplierId: w.suppliers.dairy, purchaseDocumentId: null, lines: [{ productId: w.products.rice, qty: 2 }], reasonCode: 'defect', reasonText: null,
  photoIds: [await fakePhoto(ctx, { purpose: 'damage' })], overdraftConfirmed: false, clientCreatedAt: T0.toISOString(), ...over });
const output = (ctx: Ctx, qty = 5) => recordOutput(ctx, { idempotencyKey: key(), lines: [{ productId: w.products.lambMeat, qty }], clientCreatedAt: T0.toISOString() });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('issueToWorker', () => {
  it('right PIN → issue posted, stock of the cex goes down, the journal names the worker; the same key replays', async () => {
    await stock(w.loc.cex, w.products.lambMeat, 10);
    const input = issueInput();
    const res = data(await issueToWorker(w.ctx.cex, input));
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(6);
    const doc = data(await getDocument(w.ctx.admin, { id: res.documentId }));
    expect([doc.type, doc.status, doc.worker?.id, doc.author.userId, doc.lines.map((l) => [l.productId, l.qty]), doc.createdAt])
      .toEqual(['issue', 'posted', worker().id, w.ctx.cex.actor.userId, [[w.products.lambMeat, 4]], T0.toISOString()]);
    const again = await issueToWorker(w.ctx.cex, input);
    expect([again.ok, again.ok && again.replayed, again.ok && again.data.documentId]).toEqual([true, true, res.documentId]);
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(6);
  });

  it('the warehouse hands goods to the loader the same way (story 68)', async () => {
    await stock(w.loc.warehouse, w.products.rice, 50);
    data(await issueToWorker(w.ctx.warehouse, issueInput({ workerId: w.workers.loader.id, pin: w.workers.loader.pin, lines: [{ productId: w.products.rice, qty: 1, unit: 'мешок' }] })));
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(25);
  });

  it('wrong PIN → PIN_INVALID with attempts left and nothing written; 5 failures lock the PIN for 15 minutes', async () => {
    await stock(w.loc.cex, w.products.lambMeat, 10);
    const left: unknown[] = [];
    for (let i = 0; i < 4; i += 1) {
      const r = await issueToWorker(w.ctx.cex, issueInput({ pin: wrongPin(worker().pin) }));
      left.push([code(r), r.ok ? null : r.error.meta?.attemptsLeft]);
    }
    expect(left).toEqual([['PIN_INVALID', 4], ['PIN_INVALID', 3], ['PIN_INVALID', 2], ['PIN_INVALID', 1]]);
    expect(code(await issueToWorker(w.ctx.cex, issueInput({ pin: wrongPin(worker().pin) })))).toBe('RATE_LIMITED');
    const locked = await issueToWorker(w.ctx.cex, issueInput());
    expect([code(locked), locked.ok ? null : locked.error.meta?.retryAt]).toEqual(['RATE_LIMITED', new Date(T0.getTime() + 15 * MIN).toISOString()]);
    expect([await docCount('issue'), await balance(w.loc.cex, w.products.lambMeat)]).toEqual([0, 10]);
    at(16);
    expect(code(await issueToWorker(w.ctx.cex, issueInput()))).toBe('OK');
  });

  it('a worker of another point or a disabled worker is refused, nothing written', async () => {
    await stock(w.loc.cex, w.products.lambMeat, 10);
    expect(code(await issueToWorker(w.ctx.cex, issueInput({ workerId: w.workers.loader.id, pin: w.workers.loader.pin })))).toBe('FORBIDDEN');
    const off = w.workers.cexWorkers[1];
    data(await setWorkerActive(w.ctx.admin, { workerId: off.id, active: false }));
    expect(code(await issueToWorker(w.ctx.cex, issueInput({ workerId: off.id, pin: off.pin })))).toBe('FORBIDDEN');
    expect([await docCount('issue'), await balance(w.loc.cex, w.products.lambMeat)]).toEqual([0, 10]);
  });

  it('overdraft is asked before the PIN (no attempt spent); confirmed → negative stock (story 66)', async () => {
    await stock(w.loc.cex, w.products.lambMeat, 3);
    const over = await issueToWorker(w.ctx.cex, issueInput({ pin: wrongPin(worker().pin) }));
    expect([code(over), over.ok ? null : over.error.messageKey, over.ok ? null : over.error.meta?.overdraft])
      .toEqual(['VALIDATION', 'movement.ship.overdraft', [{ productId: w.products.lambMeat, productName: expect.any(String), unit: 'kg', book: 3, shipping: 4 }]]);
    data(await issueToWorker(w.ctx.cex, issueInput({ overdraftConfirmed: true })));
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(-1);
  });

  it('FORBIDDEN for a foreign role and point; admin only at a chosen warehouse or cex', async () => {
    await stock(w.loc.cex, w.products.lambMeat, 10);
    for (const ctx of [w.ctx.rest1, w.ctx.market, w.ctx.purchaser, { ...w.ctx.cex, actingLocationId: w.loc.warehouse }, asAdmin(null), asAdmin(w.loc.rest1)]) {
      expect(code(await issueToWorker(ctx, issueInput()))).toBe('FORBIDDEN');
    }
    expect(code(await issueToWorker(asAdmin(w.loc.cex), issueInput()))).toBe('OK');
  });
});

describe('recordOutput', () => {
  it('cex stock grows; «кто делал» is optional per line; unused raw material back is output of the same product', async () => {
    const res = data(await recordOutput(w.ctx.cex, { idempotencyKey: key(), clientCreatedAt: T0.toISOString(),
      lines: [{ productId: w.products.lambMeat, qty: 12.5, workerId: worker().id }, { productId: w.products.lambCarcass, qty: 20, pieces: 1 }] }));
    expect([await balance(w.loc.cex, w.products.lambMeat), await balance(w.loc.cex, w.products.lambCarcass)]).toEqual([12.5, 20]);
    const doc = data(await getDocument(w.ctx.admin, { id: res.documentId }));
    expect([doc.type, doc.status, doc.lines.map((l) => l.workerId ?? null)]).toEqual(['output', 'posted', [worker().id, null]]);
    expect(code(await recordOutput(w.ctx.cex, { idempotencyKey: key(), clientCreatedAt: T0.toISOString(),
      lines: [{ productId: w.products.lambMeat, qty: 1, workerId: w.workers.loader.id }] }))).toBe('VALIDATION');
  });

  it('FORBIDDEN: output is cex only', async () => {
    for (const ctx of [w.ctx.warehouse, w.ctx.rest1, w.ctx.market, w.ctx.purchaser, { ...w.ctx.cex, actingLocationId: w.loc.warehouse }, asAdmin(w.loc.warehouse), asAdmin(null)]) {
      expect(code(await output(ctx))).toBe('FORBIDDEN');
    }
    expect(code(await output(asAdmin(w.loc.cex)))).toBe('OK');
  });
});

describe('writeOff', () => {
  it('reason and a mandatory photo; stock goes down; a restaurant writes off for the founders without an overdraft prompt', async () => {
    await stock(w.loc.warehouse, w.products.rice, 10);
    expect(errOf(await writeOff(w.ctx.warehouse, await writeOffInput(w.ctx.warehouse, { photoIds: [] })))?.fields).toEqual({ photoIds: 'movement.writeOff.err.photoRequired' });
    expect(errOf(await writeOff(w.ctx.warehouse, await writeOffInput(w.ctx.warehouse, { reasonCode: 'other' })))?.fields).toEqual({ reasonText: 'errors.field.required' });
    const res = data(await writeOff(w.ctx.warehouse, await writeOffInput(w.ctx.warehouse)));
    const doc = data(await getDocument(w.ctx.admin, { id: res.documentId }));
    expect([doc.type, doc.reasonCode, doc.photos.length, await balance(w.loc.warehouse, w.products.rice)]).toEqual(['write_off', 'spoiled', 1, 7]);
    data(await writeOff(w.ctx.rest1, await writeOffInput(w.ctx.rest1, { lines: [{ productId: w.products.milk, qty: 2 }], reasonCode: 'other', reasonText: 'пролили' })));
    expect(await balance(w.loc.rest1, w.products.milk)).toBe(-2);
    expect(errOf(await writeOff(w.ctx.rest1, await writeOffInput(w.ctx.warehouse)))?.fields).toEqual({ photoIds: 'movement.err.photoNotYours' });
  });

  it('overdraft at a stock point needs the same confirmation', async () => {
    await stock(w.loc.warehouse, w.products.rice, 1);
    expect(errOf(await writeOff(w.ctx.warehouse, await writeOffInput(w.ctx.warehouse)))?.messageKey).toBe('movement.ship.overdraft');
    data(await writeOff(w.ctx.warehouse, await writeOffInput(w.ctx.warehouse, { overdraftConfirmed: true })));
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(-2);
  });

  it('FORBIDDEN for a foreign role and point', async () => {
    for (const ctx of [w.ctx.purchaser, { ...w.ctx.rest1, actingLocationId: w.loc.rest2 }, asAdmin(null)]) {
      expect(code(await writeOff(ctx, await writeOffInput(ctx)))).toBe('FORBIDDEN');
    }
  });
});

describe('returnToSupplier', () => {
  it('supplier, optional purchase link, reason, mandatory photo; stock goes down; admins see the document', async () => {
    await stock(w.loc.warehouse, w.products.rice, 10);
    expect(errOf(await returnToSupplier(w.ctx.warehouse, await returnInput(w.ctx.warehouse, { photoIds: [] })))?.fields).toEqual({ photoIds: 'movement.supplierReturn.err.photoRequired' });
    const receipt = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const purchase = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId: w.loc.warehouse,
      invoiceNumber: null, noReceipt: false, receiptTotal: 10_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: 10, pricePerUnit: 1000 }], photos: [{ fileId: receipt, role: 'receipt' }], clientCreatedAt: T0.toISOString() }));
    expect(errOf(await returnToSupplier(w.ctx.warehouse, await returnInput(w.ctx.warehouse, { supplierId: w.suppliers.meatYard, purchaseDocumentId: purchase.documentId })))
      ?.fields).toEqual({ purchaseDocumentId: 'movement.supplierReturn.err.purchaseMismatch' });
    const res = data(await returnToSupplier(w.ctx.warehouse, await returnInput(w.ctx.warehouse, { purchaseDocumentId: purchase.documentId })));
    const doc = data(await getDocument(w.ctx.admin, { id: res.documentId }));
    expect([doc.type, doc.status, doc.to, doc.reasonCode, doc.photos.length, await balance(w.loc.warehouse, w.products.rice)])
      .toEqual(['supplier_return', 'posted', { kind: 'supplier', id: w.suppliers.dairy, name: expect.any(String) }, 'defect', 1, 8]);
    expect(errOf(await returnToSupplier(w.ctx.cex, await returnInput(w.ctx.cex, { purchaseDocumentId: purchase.documentId })))?.fields)
      .toEqual({ purchaseDocumentId: 'movement.supplierReturn.err.purchaseMismatch' });
  });

  it('a link to a cancelled purchase is refused — nothing is written', async () => {
    await stock(w.loc.warehouse, w.products.rice, 10);
    const receipt = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const purchase = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId: w.loc.warehouse,
      invoiceNumber: null, noReceipt: false, receiptTotal: 10_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: 10, pricePerUnit: 1000 }], photos: [{ fileId: receipt, role: 'receipt' }], clientCreatedAt: T0.toISOString() }));
    data(await cancelPurchase(w.ctx.purchaser, { documentId: purchase.documentId, reason: 'дубль' }));
    expect(errOf(await returnToSupplier(w.ctx.warehouse, await returnInput(w.ctx.warehouse, { purchaseDocumentId: purchase.documentId })))?.fields)
      .toEqual({ purchaseDocumentId: 'movement.supplierReturn.err.purchaseMismatch' });
    expect([await docCount('supplier_return'), await balance(w.loc.warehouse, w.products.rice)]).toEqual([0, 10]);
  });

  it('FORBIDDEN: not for a restaurant or the Market, nor a foreign role or point', async () => {
    for (const ctx of [w.ctx.rest1, w.ctx.market, w.ctx.purchaser, asAdmin(w.loc.rest1), asAdmin(w.loc.market), { ...w.ctx.warehouse, actingLocationId: w.loc.cex }]) {
      expect(code(await returnToSupplier(ctx, await returnInput(ctx)))).toBe('FORBIDDEN');
    }
  });
});

describe('min stock after a decrease (story 76)', () => {
  it('issue, write-off and supplier return each leave one min-stock task for the product and point', async () => {
    data(await setMinStock(w.ctx.admin, { productId: w.products.lambMeat, locationId: w.loc.cex, minQty: 5 }));
    data(await setMinStock(w.ctx.admin, { productId: w.products.rice, locationId: w.loc.warehouse, minQty: 9 }));
    data(await setMinStock(w.ctx.admin, { productId: w.products.water, locationId: w.loc.warehouse, minQty: 6 }));
    await stock(w.loc.cex, w.products.lambMeat, 6);
    await stock(w.loc.warehouse, w.products.rice, 10);
    await stock(w.loc.warehouse, w.products.water, 7);
    data(await issueToWorker(w.ctx.cex, issueInput()));
    data(await writeOff(w.ctx.warehouse, await writeOffInput(w.ctx.warehouse)));
    data(await returnToSupplier(w.ctx.warehouse, await returnInput(w.ctx.warehouse, { lines: [{ productId: w.products.water, qty: 2 }] })));
    const tasks = data(await listTasks(w.ctx.purchaser, {})).filter((t) => t.origin === 'min_stock').map((t) => [t.productId, t.toLocationId]);
    expect(tasks.sort()).toEqual([[w.products.lambMeat, w.loc.cex], [w.products.rice, w.loc.warehouse], [w.products.water, w.loc.warehouse]].sort());
  });
});

describe('cancelRecent', () => {
  it('the author cancels output, write-off, supplier return within 2 hours; reverse movements bring the stock back', async () => {
    await stock(w.loc.warehouse, w.products.rice, 10);
    const out = data(await output(w.ctx.cex, 5));
    const off = data(await writeOff(w.ctx.warehouse, await writeOffInput(w.ctx.warehouse)));
    const ret = data(await returnToSupplier(w.ctx.warehouse, await returnInput(w.ctx.warehouse)));
    at(119);
    expect(code(await cancelRecent(w.ctx.cex, { documentId: out.documentId }))).toBe('OK'); // автор в окне — причина необязательна
    expect(code(await cancelRecent(w.ctx.warehouse, { documentId: off.documentId, reason: '' }))).toBe('OK');
    expect(code(await cancelRecent(w.ctx.warehouse, { documentId: ret.documentId, reason: 'ошибся' }))).toBe('OK');
    expect([await balance(w.loc.cex, w.products.lambMeat), await balance(w.loc.warehouse, w.products.rice)]).toEqual([0, 10]);
    expect(data(await getDocument(w.ctx.admin, { id: off.documentId })).status).toBe('cancelled');
    expect(code(await cancelRecent(w.ctx.warehouse, { documentId: off.documentId, reason: 'ещё раз' }))).toBe('CONFLICT');
  });

  it('after 2 hours — only the admin with a reason; the issue — never the author, the admin at any time', async () => {
    await stock(w.loc.cex, w.products.lambMeat, 10);
    const out = data(await output(w.ctx.cex, 5));
    const iss = data(await issueToWorker(w.ctx.cex, issueInput()));
    at(121);
    const late = await cancelRecent(w.ctx.cex, { documentId: out.documentId, reason: 'ошибся' });
    expect([code(late), errOf(late)?.messageKey]).toEqual(['FORBIDDEN', 'movement.cancelRecent.err.window']);
    expect(errOf(await cancelRecent(w.ctx.cex, { documentId: iss.documentId, reason: 'ошибся' }))?.messageKey).toBe('movement.cancelRecent.err.adminOnly');
    expect(code(await cancelRecent(w.ctx.admin, { documentId: out.documentId, reason: '' }))).toBe('VALIDATION');
    expect(code(await cancelRecent(w.ctx.admin, { documentId: iss.documentId }))).toBe('VALIDATION');
    expect(code(await cancelRecent(w.ctx.admin, { documentId: out.documentId, reason: 'ошибка цеха' }))).toBe('OK');
    expect(code(await cancelRecent(w.ctx.admin, { documentId: iss.documentId, reason: 'не тот работник' }))).toBe('OK');
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(10);
  });

  it('not the author → FORBIDDEN; other documents → NOT_FOUND', async () => {
    const out = data(await output(w.ctx.cex, 5));
    const otherCex = { ...w.ctx.cex, actor: { ...w.ctx.cex.actor, userId: w.ctx.warehouse.actor.userId } };
    for (const ctx of [otherCex, w.ctx.warehouse, w.ctx.purchaser]) expect(code(await cancelRecent(ctx, { documentId: out.documentId, reason: 'ошибся' }))).toBe('FORBIDDEN');
    const transfer = await withTx((tx) => createDocument(tx, w.ctx.warehouse, { type: 'transfer', kind: 'without_request', status: 'in_transit',
      locationId: w.loc.warehouse, toLocationId: w.loc.rest1, lines: [{ productId: w.products.rice, qty: 1 }], idempotencyKey: key() }));
    expect(code(await cancelRecent(w.ctx.admin, { documentId: transfer.id, reason: 'ошибся' }))).toBe('NOT_FOUND');
  });
});

describe('listSupplierPurchases', () => {
  it("lists this supplier's recent purchases into this point; other supplier or point — none; restaurant — FORBIDDEN", async () => {
    const receipt = await fakePhoto(w.ctx.purchaser);
    const p = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId: w.loc.warehouse,
      invoiceNumber: null, noReceipt: false, receiptTotal: 10_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: 10, pricePerUnit: 1000 }], photos: [{ fileId: receipt, role: 'receipt' }], clientCreatedAt: T0.toISOString() }));
    expect(data(await listSupplierPurchases(w.ctx.warehouse, { supplierId: w.suppliers.dairy })).map((x) => x.documentId)).toEqual([p.documentId]);
    expect(data(await listSupplierPurchases(w.ctx.warehouse, { supplierId: w.suppliers.meatYard }))).toEqual([]);
    expect(data(await listSupplierPurchases(w.ctx.cex, { supplierId: w.suppliers.dairy }))).toEqual([]);
    expect(code(await listSupplierPurchases(w.ctx.rest1, { supplierId: w.suppliers.dairy }))).toBe('FORBIDDEN');
  });
});
