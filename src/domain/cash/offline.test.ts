import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { cardTerminals, cashRegisters, files, locations, moneyMovements, shifts, zReports } from '@/db/schema';
import { makeWorld, resetDb, type World } from '@/testkit';
import { REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { openShift, submitShiftWithPhotos, type ShiftPhotoUpload } from './index';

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
