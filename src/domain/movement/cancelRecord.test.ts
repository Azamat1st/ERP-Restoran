// «Отменить запись» (U-27, U.3.7 №23–24): автор в окне — да; чужой или после окна — FORBIDDEN; завершённую инвентаризацию отменяет только учредитель.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getBalance, getDocument } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { cancelInventory, cancelRecent, cancelRecordRights, finishInventory, recordOutput, saveInventoryCounts, startInventory } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const HOUR = 3_600_000;
const WINDOW_HOURS = 2; // порог «Отмена своей записи, часов» по умолчанию
type R = { ok: boolean; error?: { code: string } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const balance = (locationId: Id, productId: Id) => withTx(async (tx) => (await getBalance(tx, { locationId, productId })).qty);
const cancelledEvents = (documentId: Id) => withTx(async (tx) => Number(((await tx.execute(
  sql`SELECT count(*)::int AS n FROM document_events WHERE document_id = ${documentId} AND kind = 'cancelled'`)).rows[0] as { n: number }).n));

/** Выпуск цеха: записан автором-цехом, остаток цеха растёт. */
const output = async (ctx: Ctx) => data(await recordOutput(ctx, { idempotencyKey: randomUUID(), lines: [{ productId: w.products.lambMeat, qty: 5 }], clientCreatedAt: T0.toISOString() })).documentId;
const rights = async (ctx: Ctx, documentId: Id) => cancelRecordRights(ctx, data(await getDocument(w.ctx.admin, { id: documentId })), WINDOW_HOURS);

async function finishedInventory(): Promise<Id> {
  const ctx = w.ctx.warehouse;
  const { inventoryId } = data(await startInventory(ctx, { idempotencyKey: randomUUID() }));
  data(await saveInventoryCounts(ctx, { inventoryId, counts: [{ productId: w.products.rice, qty: 7 }] }));
  data(await finishInventory(ctx, { inventoryId, blanks: 'block' }));
  return inventoryId;
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('«Отменить запись»', () => {
  it('автор в окне отменяет сам; чужой сотрудник — FORBIDDEN; экран и домен говорят одно', async () => {
    const id = await output(w.ctx.cex);
    w.setNow(new Date(T0.getTime() + HOUR));
    expect(await rights(w.ctx.cex, id)).toEqual({ canCancel: true, reasonRequired: false });
    expect(await rights(w.ctx.warehouse, id)).toEqual({ canCancel: false, reasonRequired: false });
    expect(code(await cancelRecent(w.ctx.warehouse, { documentId: id }))).toBe('FORBIDDEN');
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(5);
    expect(code(await cancelRecent(w.ctx.cex, { documentId: id }))).toBe('OK');
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(0);
  });

  it('после окна автор получает FORBIDDEN, кнопки нет; учредитель отменяет с причиной', async () => {
    const id = await output(w.ctx.cex);
    w.setNow(new Date(T0.getTime() + (WINDOW_HOURS + 1) * HOUR));
    expect(await rights(w.ctx.cex, id)).toEqual({ canCancel: false, reasonRequired: false });
    expect(code(await cancelRecent(w.ctx.cex, { documentId: id }))).toBe('FORBIDDEN');
    expect(await rights(w.ctx.admin, id)).toEqual({ canCancel: true, reasonRequired: true });
    expect(code(await cancelRecent(w.ctx.admin, { documentId: id, reason: 'ошибся цех' }))).toBe('OK');
  });

  it('учредитель отменяет чужую запись с причиной; короткая причина — VALIDATION, остаток цел', async () => {
    const id = await output(w.ctx.cex);
    expect(code(await cancelRecent(w.ctx.admin, { documentId: id, reason: 'о' }))).toBe('VALIDATION');
    expect(code(await cancelRecent(w.ctx.admin, { documentId: id }))).toBe('VALIDATION');
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(5);
    expect(code(await cancelRecent(w.ctx.admin, { documentId: id, reason: 'ошибка цеха' }))).toBe('OK');
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(0);
    expect(await cancelledEvents(id)).toBe(1);
  });

  it('повтор отмены — CONFLICT: обратные движения и событие «отменено» пишутся один раз', async () => {
    const id = await output(w.ctx.cex);
    expect(code(await cancelRecent(w.ctx.cex, { documentId: id }))).toBe('OK');
    expect(code(await cancelRecent(w.ctx.cex, { documentId: id }))).toBe('CONFLICT');
    expect(await balance(w.loc.cex, w.products.lambMeat)).toBe(0);
    expect(await cancelledEvents(id)).toBe(1);
    expect(await rights(w.ctx.cex, id)).toEqual({ canCancel: false, reasonRequired: false });
  });
});

describe('отмена завершённой инвентаризации', () => {
  it('учредитель — да, с причиной; остальные роли — FORBIDDEN', async () => {
    const id = await finishedInventory();
    for (const who of [w.ctx.warehouse, w.ctx.purchaser, w.ctx.cex, w.ctx.rest1, w.ctx.chief]) {
      expect(code(await cancelInventory(who, { inventoryId: id, reason: 'пересчитаем позже' }))).toBe('FORBIDDEN');
    }
    expect(code(await cancelInventory(w.ctx.admin, { inventoryId: id, reason: '' }))).toBe('VALIDATION');
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(7);
    expect(code(await cancelInventory(w.ctx.admin, { inventoryId: id, reason: 'пересчитаем позже' }))).toBe('OK');
    expect(await balance(w.loc.warehouse, w.products.rice)).toBe(0);
    expect(await cancelledEvents(id)).toBe(1);
  });

  it('повтор отмены — CONFLICT, журнал не дублируется', async () => {
    const id = await finishedInventory();
    data(await cancelInventory(w.ctx.admin, { inventoryId: id, reason: 'пересчитаем позже' }));
    expect(code(await cancelInventory(w.ctx.admin, { inventoryId: id, reason: 'пересчитаем позже' }))).toBe('CONFLICT');
    expect(await cancelledEvents(id)).toBe(1);
  });
});
