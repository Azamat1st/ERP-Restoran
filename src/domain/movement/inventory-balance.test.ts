// История 77 (R15), случай инвентаризации: остаток = сумма движений после «Начальных остатков», обычной и отмены завершённой.
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { stockMovements } from '@/db/schema';
import { createDocument, getBalances, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { cancelInventory, finishInventory, saveInventoryCounts, startInventory } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const asAdmin = (locationId: Id): Ctx => ({ ...w.ctx.admin, actingLocationId: locationId });

/** Сумма движений по точке и товару — прямо из журнала движений, мимо функций остатка. */
async function movementSum(locationId: Id, productId: Id): Promise<number> {
  const [r] = await getDb().select({ s: sql<string>`coalesce(sum(${stockMovements.qtyDelta}), 0)` }).from(stockMovements)
    .where(and(eq(stockMovements.locationId, locationId), eq(stockMovements.productId, productId)));
  return Math.round(Number(r.s) * 1000) / 1000;
}

/** Остаток с экрана «Остатки» (ledger.getBalances). */
async function shown(locationId: Id, productId: Id): Promise<number> {
  const rows = data(await getBalances(w.ctx.admin, { locationId }));
  return rows.find((r) => r.productId === productId)?.qty ?? 0;
}

async function inventory(ctx: Ctx, qty: number): Promise<Id> {
  const { inventoryId } = data(await startInventory(ctx, { idempotencyKey: randomUUID() }));
  data(await saveInventoryCounts(ctx, { inventoryId, counts: [{ productId: w.products.rice, qty }] }));
  data(await finishInventory(ctx, { inventoryId, blanks: 'block' }));
  return inventoryId;
}

async function output(qty: number) {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asAdmin(w.loc.warehouse), { type: 'output', kind: null, status: 'posted', locationId: w.loc.warehouse,
      lines: [{ productId: w.products.rice, qty }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('остаток = сумма движений: инвентаризация (история 77)', () => {
  it('начальные остатки 40 → приход 5 → обычная насчитала 42 → отмена обычной: 40, 45, 42, 45', async () => {
    const steps: [string, number][] = [];
    const check = async (label: string, expected: number) => {
      steps.push([label, expected]);
      expect([label, await movementSum(w.loc.warehouse, w.products.rice)]).toEqual([label, expected]);
      expect([label, await shown(w.loc.warehouse, w.products.rice)]).toEqual([label, expected]);
    };
    await inventory(w.ctx.warehouse, 40);
    await check('начальные остатки', 40);
    await output(5);
    await check('приход', 45);
    const regular = await inventory(w.ctx.warehouse, 42);
    await check('обычная', 42);
    data(await cancelInventory(w.ctx.admin, { inventoryId: regular, reason: 'посчитали не тот стеллаж' }));
    await check('отмена завершённой', 45);
    expect(steps).toHaveLength(4);
  });
});
