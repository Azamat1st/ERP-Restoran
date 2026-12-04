import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { documents } from '@/db/schema';
import { setMinStock } from '@/domain/catalog';
import { withTx } from '@/domain/platform';
import type { Ctx, DocType, DocKind, DocStatus, Id } from '@/domain/platform/types';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import {
  cancelDocument, createDocument, type DocumentDraft, DomainFailure, getBalances, getDocument, hasMovements, postMovements,
  reviseDocument, setPhotoFlag, transition,
} from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

const draft = (over: Partial<DocumentDraft> & Pick<DocumentDraft, 'type' | 'locationId'>): DocumentDraft => ({
  kind: null, status: 'posted', lines: [], idempotencyKey: randomUUID(), ...over,
});
const create = (ctx: Ctx, d: DocumentDraft) => withTx((tx) => createDocument(tx, ctx, d));
const createPosted = async (ctx: Ctx, d: DocumentDraft) => {
  const { id } = await create(ctx, d);
  await withTx((tx) => postMovements(tx, { documentId: id }));
  return id;
};
const view = async (ctx: Ctx, id: Id) => {
  const r = await getDocument(ctx, { id });
  if (!r.ok) throw new Error(r.error.code);
  return r.data;
};
const balance = async (locationId: Id, productId: Id) => {
  const r = await getBalances(w.ctx.admin, { locationId });
  if (!r.ok) throw new Error(r.error.code);
  return r.data.find((row) => row.productId === productId)?.qty ?? 0;
};
const purchase = (ctx: Ctx, over: Partial<DocumentDraft> = {}) => create(ctx, draft({
  type: 'purchase', kind: 'self', status: 'in_transit', locationId: w.loc.warehouse, toLocationId: w.loc.warehouse,
  supplierId: w.suppliers.dairy, invoiceNumber: 'A-1', receiptTotal: 41_500_00,
  lines: [{ productId: w.products.milk, qty: 41.5, pricePerUnit: 1_000_00, orderedQty: 40 }], ...over,
}));

describe('createDocument', () => {
  it('номер из последовательности своего вида, время сервера и телефона, автор, сессия, устройство', async () => {
    const first = await purchase(w.ctx.purchaser, { clientCreatedAt: '2026-12-04T07:39:30.000Z' });
    const second = await purchase(w.ctx.purchaser);
    const transfer = await create(w.ctx.warehouse, draft({ type: 'transfer', kind: 'without_request', status: 'in_transit', locationId: w.loc.warehouse,
      toLocationId: w.loc.rest1 }));
    expect([first.number, second.number, transfer.number]).toEqual([1, 2, 1]);
    const v = await view(w.ctx.admin, first.id);
    expect(v).toMatchObject({ number: 1, createdAt: T0.toISOString(), clientCreatedAt: '2026-12-04T07:39:30.000Z',
      author: { userId: w.ctx.purchaser.actor.userId, name: 'Закупщик 1' }, performedByAdmin: false, isBlind: null,
      from: { kind: 'supplier', name: 'Молочная ферма' }, to: { kind: 'location', name: 'Склад' } });
    const [row] = await getDb().select().from(documents).where(eq(documents.id, first.id));
    expect(row).toMatchObject({ sessionId: w.ctx.purchaser.actor.sessionId, deviceId: 'test-device' });
  });

  it('приёмка админа — «выполнил админ» и «не вслепую»; приёмка приёмщика — вслепую', async () => {
    const byAdmin = await create({ ...w.ctx.admin, actingLocationId: w.loc.warehouse }, draft({ type: 'receipt', status: 'done', locationId: w.loc.warehouse }));
    const byReceiver = await create(w.ctx.warehouse, draft({ type: 'receipt', status: 'done', locationId: w.loc.warehouse }));
    expect(await view(w.ctx.admin, byAdmin.id)).toMatchObject({ performedByAdmin: true, isBlind: false, marks: { performedByAdmin: true, notBlind: true } });
    expect(await view(w.ctx.admin, byReceiver.id)).toMatchObject({ performedByAdmin: false, isBlind: true, marks: { performedByAdmin: false, notBlind: false } });
  });

  it('тот же ключ от того же человека — тот же документ и replayed; от другого — CONFLICT', async () => {
    const key = randomUUID();
    const first = await purchase(w.ctx.purchaser, { idempotencyKey: key });
    const again = await purchase(w.ctx.purchaser, { idempotencyKey: key });
    expect(again).toEqual({ id: first.id, number: first.number, replayed: true });
    const other = purchase(w.ctx.purchaser2, { idempotencyKey: key });
    await expect(other).rejects.toBeInstanceOf(DomainFailure);
    await expect(other).rejects.toMatchObject({ error: { code: 'CONFLICT' } });
  });
});

type MovingCase = { type: DocType; kind: DocKind; status: DocStatus; at: keyof World['loc']; sign: 1 | -1 };
const MOVING: MovingCase[] = [
  { type: 'receipt', kind: null, status: 'done', at: 'warehouse', sign: 1 },
  { type: 'transfer', kind: 'by_request', status: 'in_transit', at: 'warehouse', sign: -1 },
  { type: 'transfer', kind: 'return', status: 'in_transit', at: 'rest1', sign: -1 },
  { type: 'supplier_return', kind: null, status: 'posted', at: 'warehouse', sign: -1 },
  { type: 'issue', kind: null, status: 'posted', at: 'cex', sign: -1 },
  { type: 'output', kind: null, status: 'posted', at: 'cex', sign: 1 },
  { type: 'write_off', kind: null, status: 'posted', at: 'rest1', sign: -1 },
];

describe('остаток = сумма движений (§7, история 77)', () => {
  it.each(MOVING)('$type/$kind: создание, исправление, отмена', async ({ type, kind, status, at, sign }) => {
    const locationId = w.loc[at];
    const id = await createPosted(w.ctx.admin, draft({ type, kind, status, locationId, lines: [{ productId: w.products.rice, qty: 10 }] }));
    const stock = at === 'warehouse' || at === 'cex';
    const read = async () => (stock ? balance(locationId, w.products.rice) : null);
    if (stock) expect(await read()).toBe(10 * sign);
    await withTx((tx) => reviseDocument(tx, w.ctx.admin, { documentId: id, lines: [{ productId: w.products.rice, qty: 12.5 }], reason: 'перевешали' }));
    if (stock) expect(await read()).toBe(12.5 * sign);
    await withTx((tx) => cancelDocument(tx, w.ctx.admin, { documentId: id, reason: 'ошибка' }));
    if (stock) expect(await read()).toBe(0);
    expect(await withTx((tx) => hasMovements(tx, { locationId }))).toBe(true);
  });

  it('закупка и заказ поставщику остаток не двигают', async () => {
    const { id } = await purchase(w.ctx.purchaser);
    await withTx((tx) => postMovements(tx, { documentId: id }));
    expect(await balance(w.loc.warehouse, w.products.milk)).toBe(0);
    expect(await withTx((tx) => hasMovements(tx, { locationId: w.loc.warehouse }))).toBe(false);
  });

  it('инвентаризация двигает на разницу: было 10, насчитали 7 → 7; исправили на 8 → 8; отмена → 10', async () => {
    await createPosted(w.ctx.warehouse, draft({ type: 'receipt', status: 'done', locationId: w.loc.warehouse, lines: [{ productId: w.products.rice, qty: 10 }] }));
    const inv = await createPosted(w.ctx.warehouse, draft({ type: 'inventory', kind: 'regular', status: 'finished', locationId: w.loc.warehouse,
      lines: [{ productId: w.products.rice, qty: 7 }] }));
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(7);
    await withTx((tx) => reviseDocument(tx, w.ctx.admin, { documentId: inv, lines: [{ productId: w.products.rice, qty: 8 }], reason: 'пересчёт' }));
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(8);
    await withTx((tx) => cancelDocument(tx, w.ctx.admin, { documentId: inv, reason: 'не та точка' }));
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(10);
  });
});

describe('версии, отмена, история', () => {
  it('исправление пишет новую версию и прежнюю шапку (revised, data.before); отмена — cancelled с причиной', async () => {
    const { id } = await purchase(w.ctx.purchaser);
    const { revision } = await withTx((tx) => reviseDocument(tx, w.ctx.purchaser, { documentId: id, reason: 'опечатка в номере',
      lines: [{ productId: w.products.milk, qty: 40, pricePerUnit: 1_000_00 }], patch: { invoiceNumber: 'A-2', receiptTotal: 40_000_00 } }));
    expect(revision).toBe(2);
    const v = await view(w.ctx.admin, id);
    expect(v).toMatchObject({ revision: 2, invoiceNumber: 'A-2', marks: { revised: true, cancelled: false } });
    expect(v.revisions.map((r) => [r.revision, r.header?.invoiceNumber, r.header?.receiptTotal, r.lines[0].qty, r.reason])).toEqual([
      [1, 'A-1', 41_500_00, 41.5, null],
      [2, 'A-2', 40_000_00, 40, 'опечатка в номере'],
    ]);
    await withTx((tx) => cancelDocument(tx, w.ctx.purchaser, { documentId: id, reason: 'не купил' }));
    const after = await view(w.ctx.admin, id);
    expect(after).toMatchObject({ status: 'cancelled', marks: { cancelled: true } });
    expect(after.events.map((e) => [e.kind, e.reason, e.actorName])).toEqual([
      ['created', null, 'Закупщик 1'], ['revised', 'опечатка в номере', 'Закупщик 1'], ['cancelled', 'не купил', 'Закупщик 1'],
    ]);
    await expect(withTx((tx) => cancelDocument(tx, w.ctx.admin, { documentId: id, reason: 'ещё раз' }))).rejects.toMatchObject({ error: { code: 'CONFLICT' } });
  });

  it('второй одновременный переход → CONFLICT {status, by, at}', async () => {
    const { id } = await purchase(w.ctx.purchaser);
    const move = (ctx: Ctx) => withTx((tx) => transition(tx, ctx, { documentId: id, from: ['in_transit'], to: 'received', event: 'accepted' }));
    const results = await Promise.allSettled([move(w.ctx.warehouse), move(w.ctx.admin)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(DomainFailure);
    expect(rejected.reason.error).toMatchObject({ code: 'CONFLICT', meta: { status: 'received', at: T0.toISOString() } });
    expect(['Приёмщик склада', 'Админ 1']).toContain(rejected.reason.error.meta.by);
  });
});

describe('getDocument: кто что видит (история 18, §4, §9)', () => {
  it('принимающая сторона непринятого входящего видит слепой вид без чисел; после приёмки — числа без денег', async () => {
    const { id } = await purchase(w.ctx.purchaser);
    const blind = await view(w.ctx.warehouse, id);
    expect(blind.blind).toBe(true);
    for (const line of blind.lines) {
      expect([line.qty, line.pieces, line.pieceWeights, line.enteredQty, line.pricePerUnit, line.orderedQty]).toEqual([null, null, null, null, null, null]);
    }
    expect(blind).toMatchObject({ receiptTotal: null, revisions: [] });
    const json = JSON.stringify(blind);
    for (const hidden of ['41.5', '4150000', '100000']) expect(json).not.toContain(hidden);
    expect(json).not.toMatch(/"(qty|pieces|pieceWeights|enteredQty|pricePerUnit|orderedQty|receiptTotal)":[\d[]/);

    await withTx((tx) => transition(tx, w.ctx.warehouse, { documentId: id, from: ['in_transit'], to: 'received', event: 'accepted' }));
    const seen = await view(w.ctx.warehouse, id);
    expect(seen).toMatchObject({ blind: false, receiptTotal: null, lines: [{ qty: 41.5, orderedQty: 40, pricePerUnit: null }] });
    expect(seen.revisions[0].header?.receiptTotal).toBeNull();
  });

  it('админ и автор — с цифрами и деньгами; чужая точка и чужой закупщик — FORBIDDEN; нет такого — NOT_FOUND', async () => {
    const { id } = await purchase(w.ctx.purchaser);
    for (const ctx of [w.ctx.admin, w.ctx.purchaser]) {
      expect(await view(ctx, id)).toMatchObject({ blind: false, receiptTotal: 41_500_00, lines: [{ qty: 41.5, pricePerUnit: 1_000_00 }] });
    }
    for (const ctx of [w.ctx.rest1, w.ctx.cex, w.ctx.purchaser2]) expect((await getDocument(ctx, { id })).ok ? 'ok' : 'denied').toBe('denied');
    expect(await getDocument(w.ctx.rest1, { id })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await getDocument(w.ctx.admin, { id: randomUUID() })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await getDocument(w.ctx.admin, { id: 'nope' })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('отправитель отгрузки видит её полностью, получатель до приёмки — вслепую', async () => {
    const { id } = await create(w.ctx.warehouse, draft({ type: 'transfer', kind: 'by_request', status: 'in_transit', locationId: w.loc.warehouse,
      fromLocationId: w.loc.warehouse, toLocationId: w.loc.rest1, lines: [{ productId: w.products.rice, qty: 3 }] }));
    expect(await view(w.ctx.warehouse, id)).toMatchObject({ blind: false, lines: [{ qty: 3 }], from: { name: 'Склад' }, to: { name: 'Ресторан 1' } });
    expect(await view(w.ctx.rest1, id)).toMatchObject({ blind: true, lines: [{ qty: null, productName: 'Рис' }] });
    expect(await getDocument(w.ctx.rest2, { id })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
  it('закупка без toLocationId: склад до приёмки видит её вслепую — без количеств и цен («куда» = locationId)', async () => {
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const { id } = await purchase(w.ctx.purchaser, { toLocationId: null, photos: [{ fileId: photo, role: 'receipt' }] });
    expect(await view(w.ctx.warehouse, id)).toMatchObject({ blind: true, receiptTotal: null,
      lines: [{ qty: null, pricePerUnit: null, orderedQty: null }], to: { kind: 'location', name: 'Склад' }, photos: [] });
    expect(await view(w.ctx.purchaser, id)).toMatchObject({ blind: false, lines: [{ qty: 41.5 }], photos: [{ fileId: photo }] });
  });
});

describe('метки документа (§3, §14, история 82)', () => {
  it('D03: онлайн с телефона, отстающего на 7 мин, — только «часы телефона: −7 мин»', async () => {
    const skewed = await purchase(w.ctx.purchaser, { clientCreatedAt: '2026-12-04T07:33:00.000Z' });
    expect(await view(w.ctx.admin, skewed.id)).toMatchObject({ clockSkewMinutes: -7, offline: false, recordedOfflineAt: null,
      marks: { clockSkew: true, offline: false } });
  });

  it('D03: отправлено через 40 мин после сохранения с телефона, спешащего на 10 мин, — «без сети» в исправленное время и «+10 мин»', async () => {
    w.setNow(new Date('2026-12-04T07:55:00Z'));
    const late = await purchase(w.ctx.purchaser, { clientCreatedAt: '2026-12-04T07:25:00.000Z', clientSentAt: '2026-12-04T08:05:00.000Z' });
    expect(await view(w.ctx.admin, late.id)).toMatchObject({ clockSkewMinutes: 10, offline: true, recordedOfflineAt: '2026-12-04T07:15:00.000Z',
      createdAt: '2026-12-04T07:55:00.000Z', marks: { clockSkew: true, offline: true } });
  });

  it('D03: отправлено через 3 мин после сохранения с верными часами — меток нет; без clientCreatedAt — меток нет', async () => {
    w.setNow(new Date('2026-12-04T07:55:00Z'));
    const near = await purchase(w.ctx.purchaser, { clientCreatedAt: '2026-12-04T07:52:00.000Z', clientSentAt: '2026-12-04T07:55:00.000Z' });
    expect(await view(w.ctx.admin, near.id)).toMatchObject({ clockSkewMinutes: 0, offline: false, recordedOfflineAt: null,
      marks: { clockSkew: false, offline: false, photoNotFromCamera: false } });
    const noClient = await purchase(w.ctx.purchaser, { clientSentAt: '2026-12-04T09:00:00.000Z' });
    expect(await view(w.ctx.admin, noClient.id)).toMatchObject({ clockSkewMinutes: null, offline: false, marks: { clockSkew: false, offline: false } });
  });

  it('фото не с камеры ставится один раз', async () => {

    const photo = await fakePhoto(w.ctx.purchaser);
    const withPhoto = await purchase(w.ctx.purchaser, { photos: [{ fileId: photo, role: 'receipt' }] });
    await withTx((tx) => setPhotoFlag(tx, { documentId: withPhoto.id, flag: 'far' }));
    await withTx((tx) => setPhotoFlag(tx, { documentId: withPhoto.id, flag: 'ok' }));
    expect(await view(w.ctx.admin, withPhoto.id)).toMatchObject({ photoFlag: 'far', photos: [{ fileId: photo, role: 'receipt' }], marks: { photoNotFromCamera: true } });
  });
});

describe('getBalances (§4: остатки)', () => {
  it('админ — любой склад, закупщик — склады и цеха, приёмщик — своя; ресторан — без остатка; минимум и минус помечены', async () => {
    await createPosted(w.ctx.warehouse, draft({ type: 'receipt', status: 'done', locationId: w.loc.warehouse, lines: [{ productId: w.products.rice, qty: 5 }] }));
    await createPosted(w.ctx.warehouse, draft({ type: 'write_off', status: 'posted', locationId: w.loc.warehouse, lines: [{ productId: w.products.water, qty: 2 }] }));
    expect((await setMinStock(w.ctx.purchaser, { productId: w.products.rice, locationId: w.loc.warehouse, minQty: 8 })).ok).toBe(true);
    for (const ctx of [w.ctx.admin, w.ctx.purchaser, w.ctx.warehouse]) {
      const r = await getBalances(ctx, { locationId: w.loc.warehouse, onlyNonZero: true });
      expect(r.ok && r.data.map((b) => [b.productName, b.qty, b.minQty, b.belowMin, b.negative])).toEqual([
        ['Вода', -2, null, false, true], ['Рис', 5, 8, true, false],
      ]);
    }
    const search = await getBalances(w.ctx.warehouse, { locationId: w.loc.warehouse, search: 'РИ' });
    expect(search.ok && search.data.map((b) => b.productName)).toEqual(['Рис']);
    expect(await getBalances(w.ctx.cex, { locationId: w.loc.warehouse })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await getBalances(w.ctx.purchaser, { locationId: w.loc.rest1 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await getBalances(w.ctx.rest1, { locationId: w.loc.rest1 })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });
});

describe('инвентаризация под блокировкой точки (§7)', () => {
  it('приход в ту же точку во время инвентаризации не ломает «остаток = насчитано» (два параллельных вызова)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let markPosted!: () => void;
    const posted = new Promise<void>((resolve) => { markPosted = resolve; });
    const incoming = withTx(async (tx) => {
      const { id } = await createDocument(tx, w.ctx.warehouse, draft({ type: 'receipt', kind: 'unplanned', locationId: w.loc.warehouse,
        lines: [{ productId: w.products.rice, qty: 5 }] }));
      await postMovements(tx, { documentId: id });
      markPosted();
      await gate;
    });
    await posted;
    const inventory = createPosted(w.ctx.warehouse, draft({ type: 'inventory', kind: 'regular', locationId: w.loc.warehouse,
      lines: [{ productId: w.products.rice, qty: 10 }] }));
    const SETTLE_MS = 300;
    await Promise.race([inventory, new Promise((resolve) => setTimeout(resolve, SETTLE_MS))]);
    release();
    await Promise.all([incoming, inventory]);
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(10);
  });
});
