// Круг 3, часть A1 (решения 1.3 и 4.1): вид цеха у точки и поля части туши у товара.
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { changeLog } from '@/db/schema';
import { makeWorld, resetDb, type World } from '@/testkit';
import { setMeatParts } from '@/testkit/productionWorld';
import { createLocation, createProduct, listLocations, listProducts, setProductActive, updateLocation, updateProduct } from './index';

let w: World;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});

const locationById = async (id: string) => {
  const all = await listLocations(w.ctx.admin, {});
  if (!all.ok) throw new Error('listLocations');
  return all.data.find((l) => l.id === id);
};
const productById = async (id: string) => {
  const all = await listProducts(w.ctx.admin, {});
  if (!all.ok) throw new Error('listProducts');
  return all.data.find((p) => p.id === id);
};

describe('вид цеха', () => {
  it('прежний цех мира — мясной, у остальных точек вида нет', async () => {
    expect((await locationById(w.loc.cex))?.cexKind).toBe('meat');
    expect((await locationById(w.loc.warehouse))?.cexKind).toBeNull();
    expect((await locationById(w.loc.rest1))?.cexKind).toBeNull();
  });

  it('новый цех без вида — мясной, с видом — как задано; вид у не-цеха — VALIDATION', async () => {
    const plain = await createLocation(w.ctx.admin, { idempotencyKey: 'cex-a', name: 'Цех без вида', type: 'cex' });
    const bakery = await createLocation(w.ctx.admin, { idempotencyKey: 'cex-b', name: 'Производственный цех', type: 'cex', cexKind: 'production' });
    if (!plain.ok || !bakery.ok) throw new Error('createLocation');
    expect((await locationById(plain.data.id))?.cexKind).toBe('meat');
    expect((await locationById(bakery.data.id))?.cexKind).toBe('production');
    const wrong = await createLocation(w.ctx.admin, { idempotencyKey: 'rest-x', name: 'Ресторан с видом', type: 'restaurant', cexKind: 'meat' });
    expect(wrong.ok ? null : wrong.error.fields).toEqual({ cexKind: 'catalog.location.cexKindOnlyCex' });
  });

  it('смена вида пишет журнал изменений «было — стало»; не учредитель — FORBIDDEN', async () => {
    const refused = await updateLocation(w.ctx.cex, { id: w.loc.cex, cexKind: 'production' });
    expect(refused.ok ? null : refused.error.code).toBe('FORBIDDEN');
    expect((await updateLocation(w.ctx.admin, { id: w.loc.cex, cexKind: 'production' })).ok).toBe(true);
    expect((await locationById(w.loc.cex))?.cexKind).toBe('production');
    const rows = await getDb().select().from(changeLog)
      .where(and(eq(changeLog.entity, 'location'), eq(changeLog.entityId, w.loc.cex), eq(changeLog.action, 'update')));
    const kindOf = (snapshot: unknown) => (snapshot as { cexKind?: unknown } | null)?.cexKind;
    expect(rows.map((r) => [kindOf(r.before), kindOf(r.after)])).toEqual([['meat', 'production']]);
  });

  it('уход из цеха обнуляет вид, возврат в цех без вида — мясной', async () => {
    const created = await createLocation(w.ctx.admin, { idempotencyKey: 'cex-c', name: 'Новый цех', type: 'cex', cexKind: 'production' });
    if (!created.ok) throw new Error('createLocation');
    expect((await updateLocation(w.ctx.admin, { id: created.data.id, type: 'warehouse' })).ok).toBe(true);
    expect((await locationById(created.data.id))?.cexKind).toBeNull();
    expect((await updateLocation(w.ctx.admin, { id: created.data.id, type: 'cex' })).ok).toBe(true);
    expect((await locationById(created.data.id))?.cexKind).toBe('meat');
  });
});

describe('часть туши: из какого сырья и норма выхода', () => {
  const part = (name: string, extra: Record<string, unknown>) => ({
    idempotencyKey: `part:${name}`, name, group: null, baseUnit: 'kg' as const, packUnits: [], isMeat: true, hasPieces: false, supplyLocationId: null, ...extra,
  });

  it('часть с нормой сохраняется и читается', async () => {
    const leg = await createProduct(w.ctx.admin, part('Окорок', { cutFromProductId: w.products.lambCarcass, yieldPct: 22.5 }));
    if (!leg.ok) throw new Error(JSON.stringify(leg.error));
    expect(await productById(leg.data.id)).toMatchObject({ cutFromProductId: w.products.lambCarcass, yieldPct: 22.5 });
  });

  it('сырьё без нормы, норма вне 0…100, часть из штучного и сама из себя — VALIDATION', async () => {
    const fields = async (input: Record<string, unknown>) => {
      const r = await createProduct(w.ctx.admin, part('Проверка', input));
      return r.ok ? null : r.error.fields;
    };
    expect(await fields({ cutFromProductId: w.products.lambCarcass })).toEqual({ yieldPct: 'catalog.product.cutPair' });
    expect(await fields({ cutFromProductId: w.products.lambCarcass, yieldPct: 0 })).toEqual({ yieldPct: 'catalog.product.yieldRange' });
    expect(await fields({ cutFromProductId: w.products.lambCarcass, yieldPct: 100.5 })).toEqual({ yieldPct: 'catalog.product.yieldRange' });
    expect(await fields({ cutFromProductId: w.products.water, yieldPct: 10 })).toEqual({ cutFromProductId: 'catalog.product.cutOnlyKg' });
    expect(await updateProduct(w.ctx.admin, { id: w.products.lambMeat, cutFromProductId: w.products.lambMeat, yieldPct: 10 }))
      .toMatchObject({ ok: false, error: { fields: { cutFromProductId: 'catalog.product.cutSelf' } } });
  });

  it('сумма норм частей одного сырья выше 100 % — VALIDATION с суммой', async () => {
    expect((await updateProduct(w.ctx.admin, { id: w.products.lambMeat, cutFromProductId: w.products.lambCarcass, yieldPct: 70 })).ok).toBe(true);
    const over = await createProduct(w.ctx.admin, part('Рёбра', { cutFromProductId: w.products.lambCarcass, yieldPct: 35 }));
    expect(over).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { yieldPct: 'catalog.product.yieldOver100' }, meta: { sum: 105 } } });
    expect((await createProduct(w.ctx.admin, part('Рёбра', { cutFromProductId: w.products.lambCarcass, yieldPct: 30 }))).ok).toBe(true);
  });

  it('поля части правит только учредитель (как справочник товаров)', async () => {
    const r = await updateProduct(w.ctx.purchaser, { id: w.products.lambMeat, cutFromProductId: w.products.lambCarcass, yieldPct: 50 });
    expect(r).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('включение части проходит ту же проверку суммы норм: 70 + 25 + 10 → VALIDATION с суммой 105', async () => {
    const { bones } = await setMeatParts(w);
    expect((await setProductActive(w.ctx.admin, { id: bones, active: false })).ok).toBe(true);
    const liver = await createProduct(w.ctx.admin, { idempotencyKey: 'liver', name: 'Печень баранья', group: null, baseUnit: 'kg', packUnits: [],
      isMeat: true, hasPieces: false, supplyLocationId: null, cutFromProductId: w.products.lambCarcass, yieldPct: 25 });
    expect(liver.ok).toBe(true);
    const back = await setProductActive(w.ctx.admin, { id: bones, active: true });
    expect(back).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { yieldPct: 'catalog.product.yieldOver100' }, meta: { sum: 105 } } });
    expect((await productById(bones))?.isActive).toBe(false);
  });
});
