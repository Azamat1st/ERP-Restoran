import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { files, suggestions } from '@/db/schema';
import { createDocument, transition } from '@/domain/ledger';
import { catchFailure } from '@/domain/ledger';
import { config, ok, registerJob, withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { writeOff } from '@/domain/movement';
import { correctPurchase, submitPurchase, submitPurchaseWithPhotos, type PurchaseInput } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet, recount } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { deleteOrphanPhotos, photoTimeFlag, readPhoto, storePhoto, storePhotoInTx, type StorePhotoInput } from './index';
import { ORPHAN_JOB } from './register';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const WEBP = new Uint8Array([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBPVP8 ')]);
const HEIC = new Uint8Array([0, 0, 0, 24, ...Buffer.from('ftypheic'), 0, 0, 0, 0]);
const PDF = new Uint8Array([...Buffer.from('%PDF-1.4\n'), 1, 2, 3]);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

const input = (over: Partial<StorePhotoInput> = {}): StorePhotoInput => ({
  idempotencyKey: randomUUID(), bytes: JPEG, mimeType: 'image/jpeg', purpose: 'goods', exifTakenAt: null, fileModifiedAt: null, ...over,
});
const store = async (ctx: Ctx, over: Partial<StorePhotoInput> = {}) => {
  const r = await storePhoto(ctx, input(over));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.data;
};
const readAll = async (stream: ReadableStream) => new Uint8Array(await new Response(stream).arrayBuffer());

describe('storePhoto (§14)', () => {
  it('JPEG, PNG, WebP, HEIC; время снимка exif → file → unknown; тип по первым байтам', async () => {
    const jpeg = await store(w.ctx.purchaser, { exifTakenAt: '2026-12-04T07:35:00.000Z', fileModifiedAt: '2026-12-04T07:39:00.000Z' });
    expect(jpeg).toMatchObject({ takenAt: '2026-12-04T07:35:00.000Z', takenAtSource: 'exif' });
    expect(await store(w.ctx.purchaser, { bytes: PNG, fileModifiedAt: '2026-12-04T07:39:00.000Z' })).toMatchObject({ takenAtSource: 'file', takenAt: '2026-12-04T07:39:00.000Z' });
    expect(await store(w.ctx.purchaser, { bytes: WEBP })).toMatchObject({ takenAtSource: 'unknown', takenAt: null });
    const heic = await store(w.ctx.purchaser, { bytes: HEIC, mimeType: 'application/octet-stream' });
    const [row] = await getDb().select().from(files).where(eq(files.id, heic.fileId));
    expect(row).toMatchObject({ mime: 'image/heic', size: HEIC.length, uploadedBy: w.ctx.purchaser.actor.userId });
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(path.join(config.uploadDir, row.path))).toBe(true);
  });

  it('не картинка, пусто или больше 10 МБ → VALIDATION; предложение от админа → FORBIDDEN', async () => {
    for (const bytes of [new Uint8Array([...Buffer.from('GIF89a'), 0, 0]), new Uint8Array(Buffer.from('hello jpeg')), new Uint8Array(0),
      new Uint8Array(10 * 1024 * 1024 + 1).fill(0xff)]) {
      expect(await storePhoto(w.ctx.purchaser, input({ bytes }))).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    }
    expect(await storePhoto(w.ctx.admin, input({ purpose: 'suggestion' }))).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('тот же ключ от того же человека — то же фото; от другого — CONFLICT', async () => {
    const key = randomUUID();
    const first = await store(w.ctx.warehouse, { idempotencyKey: key });
    expect(await store(w.ctx.warehouse, { idempotencyKey: key, bytes: PNG })).toEqual(first);
    expect(await storePhoto(w.ctx.cex, input({ idempotencyKey: key }))).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });
});

describe('readPhoto (§14)', () => {
  it('загрузивший, админ и люди точек документа — да; чужие — FORBIDDEN; получатель до приёмки — FORBIDDEN (D04)', async () => {
    const { fileId } = await store(w.ctx.warehouse);
    const ok = async (ctx: Ctx) => {
      const r = await readPhoto(ctx, { fileId });
      return r.ok && { mime: r.data.mimeType, size: r.data.size, bytes: await readAll(r.data.stream) };
    };
    const forbidden = { ok: false, error: { code: 'FORBIDDEN' } };
    expect(await readPhoto(w.ctx.rest1, { fileId })).toMatchObject(forbidden);
    const doc = await withTx((tx) => createDocument(tx, w.ctx.warehouse, { type: 'transfer', kind: 'without_request', status: 'in_transit',
      locationId: w.loc.warehouse, fromLocationId: w.loc.warehouse, toLocationId: w.loc.rest1, lines: [], idempotencyKey: randomUUID(),
      photos: [{ fileId, role: 'damage' }] }));
    expect(await readPhoto(w.ctx.rest1, { fileId })).toMatchObject(forbidden);
    for (const ctx of [w.ctx.warehouse, w.ctx.admin]) expect(await ok(ctx)).toEqual({ mime: 'image/jpeg', size: JPEG.length, bytes: JPEG });
    await withTx((tx) => transition(tx, w.ctx.rest1, { documentId: doc.id, from: ['in_transit'], to: 'received', event: 'accepted' }));
    expect(await ok(w.ctx.rest1)).toEqual({ mime: 'image/jpeg', size: JPEG.length, bytes: JPEG });
    for (const ctx of [w.ctx.rest2, w.ctx.purchaser]) expect(await readPhoto(ctx, { fileId })).toMatchObject(forbidden);
    expect(await readPhoto(w.ctx.admin, { fileId: randomUUID() })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('чек закупки: склад-получатель — FORBIDDEN, пока не принята, и файл — после приёмки; админ и закупщик — всегда (D04)', async () => {
    const { fileId } = await store(w.ctx.purchaser, { purpose: 'receipt' });
    const doc = await withTx((tx) => createDocument(tx, w.ctx.purchaser, { type: 'purchase', kind: 'self', status: 'in_transit',
      locationId: w.loc.warehouse, supplierId: w.suppliers.dairy, lines: [], idempotencyKey: randomUUID(), photos: [{ fileId, role: 'receipt' }] }));
    expect(await readPhoto(w.ctx.warehouse, { fileId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    for (const ctx of [w.ctx.admin, w.ctx.purchaser]) expect((await readPhoto(ctx, { fileId })).ok).toBe(true);
    await withTx((tx) => transition(tx, w.ctx.warehouse, { documentId: doc.id, from: ['in_transit'], to: 'received', event: 'accepted' }));
    for (const ctx of [w.ctx.warehouse, w.ctx.admin, w.ctx.purchaser]) expect((await readPhoto(ctx, { fileId })).ok).toBe(true);
  });

  it('окно пересчёта (D06): принимающему фото входящего — FORBIDDEN после приёмки с расхождением, до пересчёта; админу — всегда', async () => {
    const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
    const fileId = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const documentId = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
      toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null,
      deliveryNote: null, lines: [{ productId: w.products.rice, qty: 50, unit: null, pricePerUnit: 4000, priceConfirmed: true }],
      photos: [{ fileId, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId }));
    // 45 кг вместо 50 — вне допуска 1%: расхождение, пересчёт доступен, окно открыто.
    const r = data(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 45 })) }));
    expect(r.comparison?.canRecount).toBe(true);
    expect(await readPhoto(w.ctx.rest1, { fileId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect((await readPhoto(w.ctx.admin, { fileId })).ok).toBe(true);
    data(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId: r.receiptId, lines: [{ productId: w.products.rice, qty: 46 }] }));
    for (const ctx of [w.ctx.rest1, w.ctx.admin]) expect((await readPhoto(ctx, { fileId })).ok).toBe(true);
  });

  it('фото предложения — админ и автор', async () => {
    const { fileId } = await store(w.ctx.rest1, { purpose: 'suggestion' });
    await getDb().insert(suggestions).values({ authorUserId: w.ctx.rest1.actor.userId, recordedByUserId: w.ctx.rest1.actor.userId, text: 'идея',
      photoFileId: fileId, screen: '/l', status: 'new', createdAt: T0, clientCreatedAt: T0, idempotencyKey: randomUUID() });
    expect((await readPhoto(w.ctx.admin, { fileId })).ok).toBe(true);
    expect(await readPhoto(w.ctx.rest2, { fileId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});

describe('метка времени и уборка (история 34)', () => {
  it('в окне 10 минут → ok; дальше → far; время неизвестно → unknown', async () => {
    const at = (iso: string | null) => store(w.ctx.purchaser, { exifTakenAt: iso }).then((p) => p.fileId);
    const near = await at('2026-12-04T07:31:00.000Z');
    const far = await at('2026-12-04T07:29:00.000Z');
    const unknown = await at(null);
    const flag = (fileIds: Id[]) => withTx((tx) => photoTimeFlag(tx, { fileIds, operationAt: T0 }));
    expect([await flag([near]), await flag([near, far]), await flag([far, unknown]), await flag([])]).toEqual(['ok', 'far', 'unknown', 'ok']);
  });

  it('ежедневная проверка зарегистрирована и удаляет фото без документа старше суток', async () => {
    expect(() => registerJob(ORPHAN_JOB, 1000, () => undefined)).toThrow(/уже зарегистрирована/);
    const attached = await store(w.ctx.warehouse);
    const old = await store(w.ctx.warehouse);
    await withTx((tx) => createDocument(tx, w.ctx.warehouse, { type: 'write_off', kind: null, status: 'posted', locationId: w.loc.warehouse,
      lines: [], idempotencyKey: randomUUID(), photos: [{ fileId: attached.fileId, role: 'damage' }] }));
    w.setNow(new Date(T0.getTime() + 20 * 3600 * 1000));
    const fresh = await store(w.ctx.warehouse);
    const [oldRow] = await getDb().select().from(files).where(eq(files.id, old.fileId));
    expect(await deleteOrphanPhotos({ now: new Date(T0.getTime() + 25 * 3600 * 1000) })).toEqual({ deleted: 1 });
    expect(existsSync(path.join(config.uploadDir, oldRow.path))).toBe(false);
    const left = await getDb().select({ id: files.id }).from(files);
    expect(left.map((f) => f.id).sort()).toEqual([attached.fileId, fresh.fileId].sort());
  });
});

describe('PDF как Z-отчёт и чек расхода (R48)', () => {
  it('z_report и receipt принимают PDF; тип — по сигнатуре %PDF-, а не по заявленному mime', async () => {
    for (const purpose of ['z_report', 'receipt'] as const) {
      const saved = await store(w.ctx.rest1, { purpose, bytes: PDF, mimeType: 'image/jpeg' });
      expect(await readPhoto(w.ctx.rest1, { fileId: saved.fileId })).toMatchObject({ ok: true, data: { mimeType: 'application/pdf', size: PDF.length } });
    }
    const fake = await storePhoto(w.ctx.rest1, input({ purpose: 'z_report', bytes: new Uint8Array(Buffer.from('hello, i am a pdf')), mimeType: 'application/pdf' }));
    expect(fake).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { file: 'files.badTypeOrPdf' } } });
  });

  it('другие назначения PDF не принимают: files.badType', async () => {
    for (const purpose of ['goods', 'invoice', 'scale', 'damage'] as const) {
      expect(await storePhoto(w.ctx.purchaser, input({ purpose, bytes: PDF, mimeType: 'application/pdf' })))
        .toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { file: 'files.badType' } } });
    }
  });

  it('закупка (POST /api/purchases) PDF не принимает и с ролью «чек»: ни документа, ни файла', async () => {
    const key = randomUUID();
    const r = await submitPurchaseWithPhotos(w.ctx.purchaser, { payload: { idempotencyKey: key, kind: 'self', supplierId: w.suppliers.marketSeller,
      toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: 2, unit: 'мешок', pricePerUnit: 4000 }], photos: [{ fileId: 'local:0', role: 'receipt' }], clientCreatedAt: T0.toISOString() },
    photos: [{ n: 0, bytes: PDF, mimeType: 'application/pdf', role: 'receipt', exifTakenAt: null, fileModifiedAt: null }] });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { file: 'files.badType' } } });
    expect(await getDb().select().from(files)).toHaveLength(0);
    const direct = await catchFailure(() => withTx(async (tx) => ok(await storePhotoInTx(tx, w.ctx.purchaser, input({ purpose: 'receipt', bytes: PDF })))));
    expect(direct).toMatchObject({ ok: false, error: { fields: { file: 'files.badType' } } });
  });

  it('PDF Z и чека смены по id не ложится в закупку, её исправление, приёмку и списание: туда — только картинки', async () => {
    const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
    const pdfOf = async (ctx: Ctx, purpose: 'receipt' | 'z_report' = 'receipt') => (await store(ctx, { purpose, bytes: PDF, mimeType: 'application/pdf' })).fileId;
    const purchase = (fileId: Id): PurchaseInput => ({ idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.rest1,
      invoiceNumber: null, noReceipt: false, receiptTotal: 200000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty: 50, unit: null, pricePerUnit: 4000, priceConfirmed: true }], photos: [{ fileId, role: 'receipt' }], clientCreatedAt: T0.toISOString() });
    const refused = (field: string, key: string) => ({ ok: false, error: { code: 'VALIDATION', fields: { [field]: key } } });
    expect(await submitPurchase(w.ctx.purchaser, purchase(await pdfOf(w.ctx.purchaser)))).toMatchObject(refused('photos', 'purchasing.err.photoNotYours'));
    // картинка проходит, как раньше; её исправление с PDF вместо картинки — отказ
    const documentId = data(await submitPurchase(w.ctx.purchaser, purchase((await store(w.ctx.purchaser, { purpose: 'receipt' })).fileId))).documentId;
    expect(await correctPurchase(w.ctx.purchaser, { documentId, purchase: purchase(await pdfOf(w.ctx.purchaser)), reason: null }))
      .toMatchObject(refused('photos', 'purchasing.err.photoNotYours'));
    const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId }));
    expect(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId, photoIds: [await pdfOf(w.ctx.rest1)], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 50 })) }))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION', meta: { fields: { photoIds: 'receiving.err.photoNotYours' } } } }); // приёмка отдаёт поля в meta (fail)
    expect(await writeOff(w.ctx.rest1, { idempotencyKey: randomUUID(), lines: [{ productId: w.products.milk, qty: 1 }], reasonCode: 'spoiled', reasonText: null,
      photoIds: [await pdfOf(w.ctx.rest1, 'z_report')], overdraftConfirmed: false, clientCreatedAt: T0.toISOString() })).toMatchObject(refused('photoIds', 'movement.err.photoNotYours'));
  });
});
