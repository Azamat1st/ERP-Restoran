// Отчёты таска 10, половина A (§12): write_offs_returns и issues_output — строки, фильтры, чужая точка, доступ только админу.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { runReport, type ReportId } from '@/domain/reports';
import { fakePhoto, makeWorld, resetDb, type World, deactivateRestWorker } from '@/testkit';
import { cancelRecent, issueToWorker, recordOutput, returnToSupplier, ship, writeOff, type WriteOffInput } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const DAY = { from: '2026-12-05', to: '2026-12-05' };
const key = () => randomUUID();
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });
const rows = async (ctx: Ctx, reportId: ReportId, filters: Record<string, unknown> = {}) =>
  data(await runReport(ctx, { reportId, filters: { period: DAY, ...filters } })).rows;
/** Номера идут сериями по виду документа (§7) — строки узнаём по документу. */
const docs = (list: { documentId?: unknown }[]) => list.map((x) => String(x.documentId)).sort();
const ids = (...list: { documentId: Id }[]) => list.map((x) => x.documentId).sort();

async function stock(locationId: Id, productId: Id, qty: number) {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asAdmin(locationId), { type: 'output', kind: null, status: 'posted', locationId, lines: [{ productId, qty }], idempotencyKey: key() });
    await postMovements(tx, { documentId: doc.id });
  });
}
const writeOffInput = async (ctx: Ctx, over: Partial<WriteOffInput>): Promise<WriteOffInput> => ({ idempotencyKey: key(), lines: [], reasonCode: 'spoiled',
  reasonText: null, photoIds: [await fakePhoto(ctx, { purpose: 'damage' })], overdraftConfirmed: false, clientCreatedAt: T0.toISOString(), ...over });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
  await stock(w.loc.warehouse, w.products.rice, 100);
  await stock(w.loc.cex, w.products.lambMeat, 20);
});

describe('write_offs_returns', () => {
  it('one row per line of write-offs, returns to the warehouse and to suppliers; cancelled stay with the «отменено» mark; other documents stay out; filters; admin only', async () => {
    const photo = await fakePhoto(w.ctx.cex, { purpose: 'damage' });
    const cexOff = data(await writeOff(w.ctx.cex, await writeOffInput(w.ctx.cex, { photoIds: [photo], lines: [{ productId: w.products.lambMeat, qty: 2 }] })));
    const restOff = data(await writeOff(w.ctx.rest1, await writeOffInput(w.ctx.rest1, { reasonCode: 'other', reasonText: 'упало',
      lines: [{ productId: w.products.rice, qty: 1 }, { productId: w.products.milk, qty: 3 }] })));
    const supplierReturn = data(await returnToSupplier(w.ctx.warehouse, { idempotencyKey: key(), supplierId: w.suppliers.meatYard, purchaseDocumentId: null,
      lines: [{ productId: w.products.rice, qty: 4 }], reasonCode: 'defect', reasonText: null, photoIds: [await fakePhoto(w.ctx.warehouse, { purpose: 'damage' })],
      overdraftConfirmed: false, clientCreatedAt: T0.toISOString() }));
    const back = data(await ship(w.ctx.rest1, { idempotencyKey: key(), kind: 'return', requestId: null, toLocationId: w.loc.warehouse,
      lines: [{ productId: w.products.rice, qty: 2 }], reasonCode: 'excess', reasonText: null, photoIds: [], carrier: { text: 'водитель ресторана' },
      overdraftConfirmed: false, clientCreatedAt: T0.toISOString() }));
    // Отменённое списание остаётся с меткой «отменено» (как в issues_output); не попадают: отгрузка без заявки, выпуск.
    const cancelled = data(await writeOff(w.ctx.cex, await writeOffInput(w.ctx.cex, { lines: [{ productId: w.products.lambMeat, qty: 1 }] })));
    expect(code(await cancelRecent(w.ctx.cex, { documentId: cancelled.documentId }))).toBe('OK');
    data(await ship(w.ctx.warehouse, { idempotencyKey: key(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest2,
      lines: [{ productId: w.products.rice, qty: 1 }], reasonCode: null, reasonText: 'на банкет', photoIds: [], carrier: { unsignedReason: 'грузчик болен' },
      overdraftConfirmed: false, clientCreatedAt: T0.toISOString() }));

    const all = await rows(w.ctx.admin, 'write_offs_returns');
    expect(docs(all)).toEqual(ids(cexOff, restOff, restOff, supplierReturn, back, cancelled));
    expect(all.find((r) => r.documentId === cancelled.documentId)).toMatchObject({ kind: 'write_off', qty: 1, flags: ['cancelled'] });
    expect(all.find((r) => r.documentId === cexOff.documentId)).toMatchObject({ kind: 'write_off', location: 'Цех', to: null, product: 'Баранина', qty: 2, unit: 'kg',
      number: cexOff.number, reason: 'Порча', author: 'Приёмщик цеха', doc: { href: `/doc/${cexOff.documentId}` }, photo: { href: `/api/files/${photo}` }, flags: [] });
    expect(all.filter((r) => r.documentId === restOff.documentId).map((r) => [r.product, r.qty, r.reason])).toEqual(
      expect.arrayContaining([['Рис', 1, 'Другое: упало'], ['Молоко', 3, 'Другое: упало']]));
    expect(all.find((r) => r.documentId === supplierReturn.documentId)).toMatchObject({ kind: 'return_supplier', location: 'Склад', to: 'Мясной двор', qty: 4,
      reason: 'Брак', author: 'Приёмщик склада' });
    expect(all.find((r) => r.documentId === back.documentId)).toMatchObject({ kind: 'return_warehouse', location: 'Ресторан 1', to: 'Склад', reason: 'Лишнее', photo: null });

    expect(docs(await rows(w.ctx.admin, 'write_offs_returns', { kind: 'return_supplier' }))).toEqual(ids(supplierReturn));
    // Чужая точка: фильтр «Ресторан 1» не берёт строк цеха и склада.
    expect(docs(await rows(w.ctx.admin, 'write_offs_returns', { location: w.loc.rest1 }))).toEqual(ids(restOff, restOff, back));
    expect(docs(await rows(w.ctx.admin, 'write_offs_returns', { product: w.products.milk }))).toEqual(ids(restOff));
    expect(code(await runReport(w.ctx.cex, { reportId: 'write_offs_returns', filters: { period: DAY } }))).toBe('FORBIDDEN');
  });
});

describe('issues_output', () => {
  it('one row per line of issues and outputs: worker who signed or made it, who recorded, marks «выполнил админ» and «отменено»; filters; admin only', async () => {
    const [w1, w2] = w.workers.cexWorkers;
    const issued = data(await issueToWorker(w.ctx.cex, { idempotencyKey: key(), workerId: w1.id, pin: w1.pin, lines: [{ productId: w.products.lambMeat, qty: 3 }],
      overdraftConfirmed: false, clientCreatedAt: T0.toISOString() }));
    const made = data(await recordOutput(w.ctx.cex, { idempotencyKey: key(), clientCreatedAt: T0.toISOString(),
      lines: [{ productId: w.products.lambMeat, qty: 5, workerId: w2.id }, { productId: w.products.lambCarcass, qty: 40, pieces: 2 }] }));
    const byAdmin = data(await issueToWorker(asAdmin(w.loc.warehouse), { idempotencyKey: key(), workerId: w.workers.loader.id, pin: w.workers.loader.pin,
      lines: [{ productId: w.products.rice, qty: 2 }], overdraftConfirmed: false, clientCreatedAt: T0.toISOString() }));
    const undone = data(await recordOutput(w.ctx.cex, { idempotencyKey: key(), clientCreatedAt: T0.toISOString(), lines: [{ productId: w.products.lambMeat, qty: 1 }] }));
    expect(code(await cancelRecent(w.ctx.cex, { documentId: undone.documentId }))).toBe('OK');
    // Не попадает: списание.
    data(await writeOff(w.ctx.cex, await writeOffInput(w.ctx.cex, { lines: [{ productId: w.products.lambMeat, qty: 1 }] })));

    const all = await rows(w.ctx.admin, 'issues_output');
    // Строки цеха без подготовки остатка (её выпуск записал админ): выдача, две строки выпуска, отменённый выпуск.
    expect(docs(all.filter((r) => r.location === 'Цех' && !(r.flags as string[]).includes('byAdmin')))).toEqual(ids(issued, made, made, undone));
    expect(all.find((r) => r.documentId === issued.documentId)).toMatchObject({ docType: 'issue', number: issued.number, product: 'Баранина', unit: 'kg', qty: 3,
      pieces: null, worker: 'Работник цеха 1', recordedBy: 'Приёмщик цеха', flags: [], doc: { href: `/doc/${issued.documentId}` } });
    const madeRows = all.filter((r) => r.documentId === made.documentId).map((r) => [r.product, r.qty, r.pieces, r.worker, r.flags]);
    expect(madeRows).toEqual(expect.arrayContaining([['Баранина', 5, null, 'Работник цеха 2', []], ['Туша барана', 40, 2, null, []]]));
    expect(all.find((r) => r.documentId === byAdmin.documentId)).toMatchObject({ location: 'Склад', worker: 'Грузчик 1', recordedBy: 'Админ 1', flags: ['byAdmin'] });
    expect(all.find((r) => r.documentId === undone.documentId)).toMatchObject({ docType: 'output', flags: ['cancelled'] });

    expect(docs(await rows(w.ctx.admin, 'issues_output', { docType: 'issue' }))).toEqual(ids(issued, byAdmin));
    // Чужая точка: фильтр «Склад» не берёт строк цеха (остаётся склад: подготовка остатка и выдача админом).
    const warehouse = await rows(w.ctx.admin, 'issues_output', { location: w.loc.warehouse });
    expect(warehouse.every((r) => r.location === 'Склад')).toBe(true);
    expect(warehouse.map((r) => r.documentId)).toContain(byAdmin.documentId);
    expect(warehouse).toHaveLength(2);
    expect(docs(await rows(w.ctx.admin, 'issues_output', { product: w.products.lambCarcass }))).toEqual(ids(made));
    expect(code(await runReport(w.ctx.cex, { reportId: 'issues_output', filters: { period: DAY } }))).toBe('FORBIDDEN');
  });
});
