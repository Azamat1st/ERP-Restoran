import { randomBytes, randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { cardTerminals, cashRegisters, files, locations, moneyMovements, shifts, zReports } from '@/db/schema';
import { deleteOrphanPhotos, readPhoto, storePhoto } from '@/domain/files';
import { upsertExpenseArticle } from '@/domain/money';
import { makeWorld, resetDb, type World } from '@/testkit';
import { REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { getDailyReport, openShift, saveShiftDraft, submitShiftWithPhotos, type ShiftPhotoUpload } from './index';

// Таск 31: что видит сервер, когда смена приходит из очереди телефона (POST /api/shifts → submitShiftWithPhotos).
let w: World;
let reg: string;
let term: string;
const DAY = new Date('2026-12-04T07:00:00Z');
const db = () => getDb();
const jpeg = () => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(32), Buffer.from([0xff, 0xd9])]));
const zPhoto = (): ShiftPhotoUpload[] => [{ n: 0, bytes: jpeg(), mimeType: 'image/jpeg', role: 'z_report', exifTakenAt: DAY.toISOString(), fileModifiedAt: null }];
// 50 000 ₽ наличными по ККТ (фото Z ещё «local:0») и 100 000 ₽ по карте; в кассе было 10 000 ₽.
const lines = () => [
  { kind: 'revenue_cash', registerId: reg, amount: 50_000_00, zNumber: 41, checks: 120, cumulativeTotal: 9_000_000_00, photoFileId: 'local:0' },
  { kind: 'revenue_card', terminalId: term, amount: 100_000_00 },
];
const CLOSING = 60_000_00; // 10 000 + 50 000 наличными — сходится
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(DAY);
  await db().update(locations).set({ hasCashRegister: true }).where(eq(locations.id, w.loc.rest1));
  [{ id: reg }] = await db().select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.locationId, w.loc.rest1));
  [{ id: term }] = await db().select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.locationId, w.loc.rest1));
});

const openIt = async () => must(await openShift(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, kind: 'single', openedCount: 10_000_00 })).shiftId;
const payload = (shiftId: string, submitKey: string, over = {}) => ({ shiftId, submitKey, lines: lines(), diffComment: null,
  clientSubmittedAt: '2026-12-04T06:30:00.000Z', close: { closingCount: CLOSING, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }, ...over });

describe('смена из очереди телефона', () => {
  it('фото Z, пересчёт и сдача приходят одним запросом; время сдачи — по телефону', async () => {
    const shiftId = await openIt();
    const done = must(await submitShiftWithPhotos(w.ctx.rest1, { payload: payload(shiftId, randomUUID()), photos: zPhoto() }));
    expect(done).toMatchObject({ shiftId, diff: 0 });
    const [row] = await db().select().from(shifts).where(eq(shifts.id, shiftId));
    expect(row.status).toBe('submitted');
    expect(row.clientSubmittedAt?.toISOString()).toBe('2026-12-04T06:30:00.000Z');
    expect(await db().select().from(zReports).where(eq(zReports.shiftId, shiftId))).toHaveLength(1);
  });

  it('повтор того же ключа не задваивает ни смену, ни фото, ни деньги', async () => {
    const shiftId = await openIt();
    const key = randomUUID();
    const first = await submitShiftWithPhotos(w.ctx.rest1, { payload: payload(shiftId, key), photos: zPhoto() });
    const moneyAfterFirst = (await db().select().from(moneyMovements).where(eq(moneyMovements.sourceId, shiftId))).length;
    const filesAfterFirst = (await db().select().from(files)).length;
    const again = await submitShiftWithPhotos(w.ctx.rest1, { payload: payload(shiftId, key), photos: zPhoto() });
    expect(must(first)).toEqual(must(again));
    expect(again).toMatchObject({ replayed: true });
    expect((await db().select().from(moneyMovements).where(eq(moneyMovements.sourceId, shiftId))).length).toBe(moneyAfterFirst);
    expect((await db().select().from(files)).length).toBe(filesAfterFirst);
    expect(await db().select().from(zReports).where(eq(zReports.shiftId, shiftId))).toHaveLength(1);
  });

  it('другая точка смену не сдаёт — FORBIDDEN, смена остаётся открытой', async () => {
    const shiftId = await openIt();
    const r = await submitShiftWithPhotos(w.ctx.rest2, { payload: payload(shiftId, randomUUID()), photos: zPhoto() });
    expect(r).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect((await db().select().from(shifts).where(eq(shifts.id, shiftId)))[0].status).toBe('open');
  });

  it('неверный PIN второго — отказ PIN_INVALID, смена остаётся открытой', async () => {
    const shiftId = await openIt();
    const bad = payload(shiftId, randomUUID(), { close: { closingCount: CLOSING, signer: { workerId: w.workers.rest1Worker.id, pin: '0000' } } });
    const r = await submitShiftWithPhotos(w.ctx.rest1, { payload: bad, photos: zPhoto() });
    expect(r).toMatchObject({ ok: false, error: { code: 'PIN_INVALID' } });
    expect((await db().select().from(shifts).where(eq(shifts.id, shiftId)))[0].status).toBe('open');
  });

  it('фото, которого нет среди загруженных, — VALIDATION, а не смена без Z', async () => {
    const shiftId = await openIt();
    const r = await submitShiftWithPhotos(w.ctx.rest1, { payload: payload(shiftId, randomUUID()), photos: [] });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('чужая точка и уже сданная смена отказываются до записи фото: файлов не прибавляется', async () => {
    const shiftId = await openIt();
    const before = (await db().select().from(files)).length;
    expect(await submitShiftWithPhotos(w.ctx.rest2, { payload: payload(shiftId, randomUUID()), photos: zPhoto() })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    must(await submitShiftWithPhotos(w.ctx.rest1, { payload: payload(shiftId, randomUUID()), photos: zPhoto() }));
    const afterSubmit = (await db().select().from(files)).length;
    expect(afterSubmit).toBeGreaterThan(before);
    expect(await submitShiftWithPhotos(w.ctx.rest1, { payload: payload(shiftId, randomUUID()), photos: zPhoto() })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect((await db().select().from(files)).length).toBe(afterSubmit);
  });
});

// R48: PDF вместо фото Z и чека расхода — та же очередь, та же карточка отчёта дня.
const pdf = () => new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(32)]));
const upload = (n: number, role: 'z_report' | 'receipt', bytes: Uint8Array, mimeType: string): ShiftPhotoUpload =>
  ({ n, bytes, mimeType, role, exifTakenAt: null, fileModifiedAt: DAY.toISOString() });

/** Смена с Z («local:0») и расходом 2 000 ₽ с чеком («local:1»): касса 10 000 + 50 000 − 2 000 = 58 000. */
async function submitWithReceipt(photos: ShiftPhotoUpload[]) {
  const shiftId = await openIt();
  const article = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Хозтовары' })).id;
  const withExpense = [...lines(), { kind: 'expense', articleId: article, payee: 'Хозмаг', amount: 2_000_00, paidBy: 'cash', photoFileId: 'local:1' }];
  must(await submitShiftWithPhotos(w.ctx.rest1, { payload: payload(shiftId, randomUUID(), { lines: withExpense,
    close: { closingCount: 58_000_00, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } } }), photos }));
  const [row] = await db().select({ reportId: shifts.reportId }).from(shifts).where(eq(shifts.id, shiftId));
  const card = must(await getDailyReport(w.ctx.admin, { id: row.reportId }));
  const zId = card.shifts[0].zReports[0].photoFileId;
  const receiptId = card.shifts[0].lines.find((l) => l.kind === 'expense')?.photoFileId ?? '';
  return { card, zId, receiptId };
}

describe('PDF как Z-отчёт и чек расхода (R48)', () => {
  it('PDF Z и PDF чека уходят очередью; карточка отчёта знает, что это PDF; файл читается как application/pdf', async () => {
    const { card, zId, receiptId } = await submitWithReceipt([upload(0, 'z_report', pdf(), 'application/pdf'), upload(1, 'receipt', pdf(), 'application/pdf')]);
    expect(card.fileKinds).toEqual({ [zId]: 'pdf', [receiptId]: 'pdf' });
    expect(await readPhoto(w.ctx.admin, { fileId: zId })).toMatchObject({ ok: true, data: { mimeType: 'application/pdf' } });
    expect(await readPhoto(w.ctx.admin, { fileId: receiptId })).toMatchObject({ ok: true, data: { mimeType: 'application/pdf' } });
  });

  it('файлы Z и чека открывают все, кому открыт отчёт дня (гл. бухгалтер), а не только загрузивший; чужая точка — FORBIDDEN', async () => {
    const { zId, receiptId } = await submitWithReceipt([upload(0, 'z_report', pdf(), 'application/pdf'), upload(1, 'receipt', pdf(), 'application/pdf')]);
    for (const fileId of [zId, receiptId]) {
      for (const ctx of [w.ctx.chief, w.ctx.rest1, w.ctx.admin]) expect(await readPhoto(ctx, { fileId })).toMatchObject({ ok: true, data: { mimeType: 'application/pdf' } });
      for (const ctx of [w.ctx.rest2, w.ctx.purchaser]) expect(await readPhoto(ctx, { fileId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
  });

  it('фото Z и чека сданной смены — не сироты: через сутки уборка их не стирает', async () => {
    const { card, zId, receiptId } = await submitWithReceipt([upload(0, 'z_report', jpeg(), 'image/jpeg'), upload(1, 'receipt', jpeg(), 'image/jpeg')]);
    expect(card.fileKinds).toEqual({ [zId]: 'image', [receiptId]: 'image' });
    await deleteOrphanPhotos({ now: new Date(DAY.getTime() + 25 * 3600 * 1000) });
    expect(await db().select({ id: files.id }).from(files).where(inArray(files.id, [zId, receiptId]))).toHaveLength(2);
  });

  it('PDF и фото из черновика смены — живые: уборка через сутки их не стирает, сирота рядом стирается', async () => {
    const shiftId = await openIt();
    const stored = async (purpose: 'z_report' | 'receipt', bytes: Uint8Array) => must(await storePhoto(w.ctx.rest1, { idempotencyKey: randomUUID(), bytes,
      mimeType: 'application/octet-stream', purpose, exifTakenAt: null, fileModifiedAt: null })).fileId;
    const zId = await stored('z_report', pdf());
    const receiptId = await stored('receipt', jpeg());
    const orphanId = await stored('receipt', jpeg());
    must(await saveShiftDraft(w.ctx.rest1, { shiftId, payload: { lines: [{ ...lines()[0], photoFileId: zId },
      { kind: 'expense', payee: 'Хозмаг', amount: 2_000_00, paidBy: 'cash', photoFileId: receiptId }] } }));
    expect(await deleteOrphanPhotos({ now: new Date(DAY.getTime() + 25 * 3600 * 1000) })).toEqual({ deleted: 1 });
    expect((await db().select({ id: files.id }).from(files).where(inArray(files.id, [zId, receiptId, orphanId]))).map((f) => f.id).sort()).toEqual([zId, receiptId].sort());
  });
});
