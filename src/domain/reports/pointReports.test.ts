import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { withTx } from '@/domain/platform';
import { clock } from '@/domain/platform/clock';
import { createDocument, postMovements } from '@/domain/ledger';
import { ship } from '@/domain/movement';
import { makeWorld, resetDb, type World } from '@/testkit';
import { runReport } from './engine';

let w: World;
const DAY = { from: '2026-12-04', to: '2026-12-04' };

async function seedWarehouseDay(): Promise<void> {
  await withTx(async (tx) => {
    const doc = await createDocument(tx, { ...w.ctx.admin, actingLocationId: w.loc.warehouse }, { type: 'output', kind: null, status: 'posted',
      locationId: w.loc.warehouse, lines: [{ productId: w.products.rice, qty: 50 }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
  const shipped = await ship(w.ctx.warehouse, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
    lines: [{ productId: w.products.rice, qty: 10 }], reasonCode: null, reasonText: 'на банкет', photoIds: [],
    carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: clock.now().toISOString() });
  expect(shipped.ok).toBe(true);
}

const rowsOf = async (ctx: World['ctx'][keyof World['ctx']], reportId: 'location_daily' | 'supplier_receipts', filters: Record<string, unknown> = {}) => {
  const res = await runReport(ctx, { reportId, filters: { period: DAY, ...filters } });
  if (!res.ok) throw new Error(`${reportId}: ${res.error.code}`);
  return res.data;
};

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-04T08:00:00Z'));
  w = await makeWorld();
  await seedWarehouseDay();
});

describe('location_daily — товар за день по точке (U-46)', () => {
  it('склад видит свою точку: выпущено 50, отгружено 10, на конец 40; денежных колонок нет', async () => {
    const page = await rowsOf(w.ctx.warehouse, 'location_daily');
    expect(page.columns.map((c) => c.type)).not.toContain('money');
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({ location: 'Склад', beginQty: 0, receivedQty: 0, outputQty: 50, shippedQty: 10, writtenOffQty: 0, endQty: 40 });
  });

  it('чужая точка: менеджер ресторана не видит строк склада, даже если выбрал склад в фильтре', async () => {
    expect((await rowsOf(w.ctx.rest1, 'location_daily')).rows).toHaveLength(0);
    expect((await rowsOf(w.ctx.rest1, 'location_daily', { location: w.loc.warehouse })).rows).toHaveLength(0);
  });

  it('гл. бухгалтер и учредитель видят любую точку; роль без доступа получает отказ', async () => {
    expect((await rowsOf(w.ctx.chief, 'location_daily', { location: w.loc.warehouse })).rows).toHaveLength(1);
    expect((await rowsOf(w.ctx.admin, 'location_daily')).rows.length).toBeGreaterThan(0);
    const denied = await runReport(w.ctx.purchaser, { reportId: 'location_daily', filters: { period: DAY } });
    expect(denied.ok).toBe(false);
  });
});

describe('supplier_receipts — приёмки по поставщикам (U-46)', () => {
  it('без денежных колонок; роли склада и цеха имеют доступ, закупщик — нет', async () => {
    const page = await rowsOf(w.ctx.cex, 'supplier_receipts');
    expect(page.columns.map((c) => c.type)).not.toContain('money');
    expect(page.rows).toHaveLength(0);
    expect((await runReport(w.ctx.purchaser, { reportId: 'supplier_receipts', filters: { period: DAY } })).ok).toBe(false);
  });
});
