import { existsSync } from 'node:fs';
import path from 'node:path';
import { verify } from '@node-rs/argon2';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { files, locations, products, settings, suppliers, workers } from '@/db/schema';
import { clock } from '@/domain/platform/clock';
import { config } from '@/domain/platform/config';
import { fakePhoto, makeWorld, resetDb } from '@/testkit';

describe('testkit.makeWorld', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('даёт 14 ctx с ролями и точками из «Границ»', async () => {
    const w = await makeWorld();
    expect(Object.keys(w.ctx).sort()).toEqual(['admin', 'admin2', 'cashman', 'cashman2', 'cex', 'chief', 'ipacc', 'ipacc2', 'market', 'purchaser', 'purchaser2', 'rest1', 'rest2', 'warehouse']);
    expect(w.ctx.admin.actor.role).toBe('admin');
    expect(w.ctx.admin2.actor.role).toBe('admin');
    expect(w.ctx.admin.actingLocationId).toBeNull();
    expect(w.ctx.purchaser.actor.role).toBe('purchaser');
    expect(w.ctx.purchaser.actor.locationId).toBeNull();
    expect(w.ctx.warehouse.actor.role).toBe('warehouse_receiver');
    expect(w.ctx.warehouse.actingLocationId).toBe(w.loc.warehouse);
    expect(w.ctx.cex.actor.role).toBe('cex_receiver');
    expect(w.ctx.cex.actingLocationId).toBe(w.loc.cex);
    for (const key of ['rest1', 'rest2', 'market'] as const) {
      expect(w.ctx[key].actor.role).toBe('point_manager');
      expect(w.ctx[key].actingLocationId).toBe(w.loc[key]);
    }
    expect(new Set(Object.values(w.ctx).map((c) => c.actor.userId)).size).toBe(14);
  });

  it('5 точек нужных типов, грузчик и 3 работника цеха с рабочими PIN', async () => {
    const w = await makeWorld();
    const db = getDb();
    const locs = await db.select().from(locations);
    const typeOf = (id: string) => locs.find((l) => l.id === id)?.type;
    expect(locs).toHaveLength(5);
    expect([w.loc.warehouse, w.loc.cex, w.loc.rest1, w.loc.rest2, w.loc.market].map(typeOf)).toEqual([
      'warehouse', 'cex', 'restaurant', 'restaurant', 'market',
    ]);
    expect(w.workers.cexWorkers).toHaveLength(3);
    const [loader] = await db.select().from(workers).where(eq(workers.id, w.workers.loader.id));
    expect(loader.locationId).toBe(w.loc.warehouse);
    expect(await verify(loader.pinHash, w.workers.loader.pin)).toBe(true);
    const cexRows = await db.select().from(workers).where(eq(workers.locationId, w.loc.cex));
    expect(cexRows).toHaveLength(3);
  });

  it('5 товаров с указанными свойствами и 3 поставщика', async () => {
    const w = await makeWorld();
    const db = getDb();
    const byId = new Map((await db.select().from(products)).map((p) => [p.id, p]));
    const rice = byId.get(w.products.rice)!;
    expect([rice.baseUnit, rice.packUnits, rice.supplyLocationId]).toEqual(['kg', [{ name: 'мешок', factor: 25 }], w.loc.warehouse]);
    const water = byId.get(w.products.water)!;
    expect([water.baseUnit, water.packUnits[0]?.factor, water.supplyLocationId]).toEqual(['pcs', 6, w.loc.warehouse]);
    const carcass = byId.get(w.products.lambCarcass)!;
    expect([carcass.isMeat, carcass.hasPieces, carcass.baseUnit, carcass.supplyLocationId]).toEqual([true, true, 'kg', null]);
    const meat = byId.get(w.products.lambMeat)!;
    expect([meat.isMeat, meat.hasPieces, meat.baseUnit, meat.supplyLocationId]).toEqual([true, false, 'kg', w.loc.cex]);
    const milk = byId.get(w.products.milk)!;
    expect([milk.baseUnit, milk.supplyLocationId]).toEqual(['l', null]);
    expect(await db.select().from(suppliers)).toHaveLength(3);
  });

  it('строка настроек: пороги §16 и часовой пояс не UTC', async () => {
    await makeWorld();
    const [row] = await getDb().select().from(settings);
    expect(row.timezone).not.toBe('UTC');
    expect(row.thresholds).toMatchObject({
      priceGrowthGoodsPct: 3, priceGrowthGoodsWindowDays: 30, priceGrowthMeatPct: 1, priceGrowthMeatWindowDays: 7,
      priceSanityFactor: 10, overTaskPct: 10, duplicateWindowDays: 365, duplicateNoNumberDays: 1, receiveDeadlineHours: 24,
      toleranceMeatSupplierPct: 1, toleranceMeatInternalPct: 0.5, toleranceWeightedPct: 1, receiptTotalTolerancePerLine: 100,
      photoTimeWindowMinutes: 10, ownCancelWindowHours: 2, clockSkewFlagMinutes: 5,
      // второй круг (M.3.7): ключевые значения по ТЗ
      cashDiscrepancyCommentMax: 20_000, reportDeadlineMinutes: 600, managerCashLimit: 70_000_000, founderPayoutBothMin: 30_000_000,
      payrollAdvanceWarnPct: 50, alertEscalationHours: 48,
    });
  });

  it('setNow двигает clock и время всех ctx', async () => {
    const w = await makeWorld();
    const at = new Date('2026-12-05T09:30:00Z');
    w.setNow(at);
    expect(clock.now().toISOString()).toBe(at.toISOString());
    expect(w.ctx.rest1.now.toISOString()).toBe(at.toISOString());
    expect(w.ctx.admin.now.toISOString()).toBe(at.toISOString());
  });

  it('fakePhoto кладёт файл в тестовый UPLOAD_DIR и строку в files', async () => {
    const w = await makeWorld();
    const takenAt = new Date('2026-12-04T10:00:00Z');
    const id = await fakePhoto(w.ctx.purchaser, { takenAt, purpose: 'receipt' });
    const [row] = await getDb().select().from(files).where(eq(files.id, id));
    expect(row.purpose).toBe('receipt');
    expect(row.uploadedBy).toBe(w.ctx.purchaser.actor.userId);
    expect(row.exifTakenAt?.toISOString()).toBe(takenAt.toISOString());
    expect(row.takenAtSource).toBe('exif');
    expect(existsSync(path.join(config.uploadDir, row.path))).toBe(true);

    const unknownId = await fakePhoto(w.ctx.purchaser, { takenAt: null });
    const [unknown] = await getDb().select().from(files).where(eq(files.id, unknownId));
    expect([unknown.takenAtSource, unknown.exifTakenAt, unknown.purpose]).toEqual(['unknown', null, 'goods']);
  });
});
