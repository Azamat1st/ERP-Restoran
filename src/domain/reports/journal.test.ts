// Журнал операций (§12 journal, истории 21, 83): строки, метки, фильтры до минуты; ревизия 2 инвентаризации — не «исправлено».
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '@/db/client';
import { createDocument, postMovements } from '@/domain/ledger';
import { cancelRecent, correctTransfer, finishInventory, saveInventoryCounts, ship, startInventory, writeOff } from '@/domain/movement';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { REPORTS, runReport } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:40:27Z');
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const key = () => randomUUID();
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });
const journal = async (filters: Record<string, unknown> = {}) => data(await runReport(w.ctx.admin, { reportId: 'journal', filters })).rows;
const flagsOf = (rows: Record<string, unknown>[], documentId: Id) => rows.find((r) => r.documentId === documentId)?.flags as string[];

async function spoil(ctx: Ctx, qty: number) {
  const photo = await fakePhoto(ctx, { purpose: 'damage' });
  return data(await writeOff(ctx, { idempotencyKey: key(), lines: [{ productId: w.products.rice, qty }], reasonCode: 'spoiled', reasonText: null,
    photoIds: [photo], overdraftConfirmed: true, clientCreatedAt: ctx.now.toISOString() }));
}
const shipUnsigned = (qty: number) => ship(w.ctx.warehouse, { idempotencyKey: key(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
  lines: [{ productId: w.products.rice, qty }], reasonCode: null, reasonText: 'на банкет', photoIds: [], carrier: { unsignedReason: 'грузчик ушёл' },
  overdraftConfirmed: true, clientCreatedAt: w.ctx.warehouse.now.toISOString() });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('journal', () => {
  it('строка на строку документа: время, вид, номер, точка, откуда → куда, товар, автор, кто вёз, устройство и все метки', async () => {
    const own = await spoil(w.ctx.warehouse, 2);
    const byAdmin = await spoil({ ...asAdmin(w.loc.warehouse), now: T0 }, 1);
    data(await cancelRecent(w.ctx.warehouse, { documentId: own.documentId, reason: 'ошибся' }));
    const shipped = data(await shipUnsigned(3));
    data(await correctTransfer(w.ctx.warehouse, { idempotencyKey: key(), documentId: shipped.documentId, expectedRevision: 1,
      lines: [{ productId: w.products.rice, qty: 4 }], reason: null }));
    const offline = await withTx(async (tx) => {
      const doc = await createDocument(tx, w.ctx.cex, { type: 'output', kind: null, status: 'posted', locationId: w.loc.cex,
        lines: [{ productId: w.products.lambMeat, qty: 5, workerId: w.workers.cexWorkers[0].id }], idempotencyKey: key(),
        clientCreatedAt: at(-60).toISOString(), clientSentAt: at(-1).toISOString() });
      await postMovements(tx, { documentId: doc.id });
      return doc;
    });
    const skewed = await withTx(async (tx) => createDocument(tx, w.ctx.cex, { type: 'output', kind: null, status: 'posted', locationId: w.loc.cex,
      lines: [{ productId: w.products.lambMeat, qty: 1 }], idempotencyKey: key(), clientCreatedAt: at(-40).toISOString(), clientSentAt: at(-40).toISOString() }));

    const rows = await journal();
    const transfer = rows.find((r) => r.documentId === shipped.documentId)!;
    expect(transfer).toMatchObject({ at: T0.toISOString(), docType: 'transfer', number: shipped.number, product: expect.any(String), qty: 4,
      carrier: 'грузчик ушёл', route: expect.stringContaining('→') }); // без подписи грузчика — что записал отправитель (таск 12)
    expect(transfer.location).toBe(rows.find((r) => r.documentId === own.documentId)!.location);
    expect(flagsOf(rows, shipped.documentId).sort()).toEqual(['revised', 'unsigned']);
    expect(flagsOf(rows, own.documentId)).toEqual(['cancelled']);
    expect(flagsOf(rows, byAdmin.documentId)).toEqual(['byAdmin']);
    expect(flagsOf(rows, offline.id)).toEqual(['offline']);
    expect(rows.find((r) => r.documentId === offline.id)!.worker).toEqual(expect.any(String));
    expect(flagsOf(rows, skewed.id)).toEqual(['clockSkew']);
    expect(REPORTS.journal.columns.find((c) => c.id === 'at')).toMatchObject({ type: 'datetime', seconds: true });
  });

  it('фильтры: интервал «с — по» до минуты (ISO со смещением), точка, товар, сотрудник или работник, вид операции, метка', async () => {
    const early = await spoil(w.ctx.warehouse, 1);
    w.setNow(at(10));
    const late = await spoil(w.ctx.cex, 1);
    const shipped = data(await shipUnsigned(1));
    const ids = (rows: Record<string, unknown>[]) => [...new Set(rows.map((r) => r.documentId))].sort();

    expect(ids(await journal({ interval: { from: '2026-12-05T11:40:00+05:00', to: '2026-12-05T11:41:00+05:00' } }))).toEqual([early.documentId]);
    expect(ids(await journal({ interval: { from: '2026-12-05T11:49:00+05:00', to: '2026-12-05T11:51:00+05:00' } })))
      .toEqual([late.documentId, shipped.documentId].sort());
    expect(ids(await journal({ location: w.loc.cex }))).toEqual([late.documentId]);
    expect(ids(await journal({ product: w.products.water }))).toEqual([]);
    expect(ids(await journal({ person: w.ctx.cex.actor.userId }))).toEqual([late.documentId]);
    expect(ids(await journal({ docType: 'transfer' }))).toEqual([shipped.documentId]);
    expect(ids(await journal({ flag: 'unsigned' }))).toEqual([shipped.documentId]);
  });

  it('завершённая инвентаризация пишет ревизию 2 — журнал не называет её «исправлено»', async () => {
    const sheet = data(await startInventory(w.ctx.warehouse, { idempotencyKey: key() }));
    data(await saveInventoryCounts(w.ctx.warehouse, { inventoryId: sheet.inventoryId, counts: [{ productId: w.products.rice, qty: 5 }] }));
    data(await finishInventory(w.ctx.warehouse, { inventoryId: sheet.inventoryId, blanks: 'keep_book' }));
    const rows = (await journal()).filter((r) => r.documentId === sheet.inventoryId);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => !(r.flags as string[]).includes('revised'))).toBe(true);
  });
});

/** Сессия базы в UTC (как на сервере в облаке): каждое новое соединение пула первым делом ставит пояс UTC. */
async function useUtcSession() {
  await closeDb();
  (getDb() as unknown as { $client: Pool }).$client.on('connect', (client) => { void client.query("SET TIME ZONE 'UTC'"); });
  const res = await getDb().execute<{ tz: string }>(sql`SELECT current_setting('TimeZone') AS tz`);
  expect(res.rows[0]?.tz).toBe('UTC');
}

describe('journal: «с — по» — настенное время пояса бизнеса (§3, R19, история 83)', () => {
  afterEach(async () => { await closeDb(); });

  it('значение без смещения при сессии базы в UTC: «с 11:40 по 11:40» находит запись 11:40:27 по Ташкенту', async () => {
    const doc = await spoil(w.ctx.warehouse, 1); // T0 = 06:40:27Z = 11:40:27 в Ташкенте
    await useUtcSession();
    const ids = async (from: string, to: string) => [...new Set((await journal({ interval: { from, to } })).map((r) => r.documentId))];
    expect(await ids('2026-12-05T11:40', '2026-12-05T11:40')).toEqual([doc.documentId]);
    expect(await ids('2026-12-05T11:30', '2026-12-05T11:39')).toEqual([]);
    expect(await ids('2026-12-05T11:41', '2026-12-05T11:50')).toEqual([]);
    expect(await ids('2026-12-05T06:40', '2026-12-05T06:41')).toEqual([]);
  });

  it('проверка «с» не позже «по» сравнивает моменты, а не строки — при любом виде концов', async () => {
    const run = (from: string, to: string) => runReport(w.ctx.admin, { reportId: 'journal', filters: { interval: { from, to } } });
    const code = (r: Awaited<ReturnType<typeof run>>) => (r.ok ? 'OK' : r.error.code);
    expect(code(await run('2026-12-05T11:40', '2026-12-05T06:45:00Z'))).toBe('OK'); // 06:45Z = 11:45 в Ташкенте
    expect(code(await run('2026-12-05T11:40', '2026-12-05T06:30:00Z'))).toBe('VALIDATION'); // 11:30 — раньше начала
    expect(code(await run('2026-12-05T06:50:00Z', '2026-12-05T11:45'))).toBe('VALIDATION'); // 11:50 после 11:45
    expect(code(await run('2026-12-05T11:40', '2026-12-05T11:40'))).toBe('OK'); // одна минута целиком
    expect(code(await run('5 декабря', '2026-12-05T11:40'))).toBe('VALIDATION');
  });
});
