import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { changeLog } from '@/db/schema';
import { clock } from '@/domain/platform';
import { makeWorld, resetDb, WORLD_TIMEZONE, type World } from '@/testkit';
import {
  createLocation, createProduct, createSupplier, getSettings, listLocations, listMinStock, listProducts, listSuppliers, setLocationActive,
  setMinStock, setProductActive, setSupplierActive, updateLocation, updateProduct, updateSettings, updateSupplier,
} from './index';

let w: World;
let n = 0;
const key = () => `key-${(n += 1)}`;
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const fields = (r: { ok: boolean; error?: { fields?: Record<string, string> } }) => (r.ok ? {} : (r.error!.fields ?? {}));
// Вход нарочно бывает неверным (проверка zod), поэтому тип — как у команды.
const product = (over: Record<string, unknown> = {}): Parameters<typeof createProduct>[1] => ({
  idempotencyKey: key(), name: `Товар ${n}`, group: null, baseUnit: 'kg', packUnits: [], isMeat: false, hasPieces: false, supplyLocationId: null, ...over,
}) as Parameters<typeof createProduct>[1];
const changes = (entityId: string) => getDb().select().from(changeLog).where(eq(changeLog.entityId, entityId));

beforeEach(async () => {
  await resetDb();
  clock.set(new Date('2026-12-04T08:00:00Z'));
  w = await makeWorld();
});

describe('точки (истории 3, 5, 6)', () => {
  it('новая точка сразу в активном списке у закупщика; признаки по типу; повтор отправки — та же точка', async () => {
    const input = { idempotencyKey: key(), name: 'Пекарня', type: 'cex' as const };
    const first = await createLocation(w.ctx.admin, input);
    const again = await createLocation(w.ctx.admin, input);
    expect(again.ok && first.ok && again.data.id).toBe(first.ok && first.data.id);
    expect(again.ok && again.replayed).toBe(true);
    const list = await listLocations(w.ctx.purchaser, { activeOnly: true });
    const created = list.ok && list.data.find((l: { name: string }) => l.name === 'Пекарня');
    expect(created).toMatchObject({ type: 'cex', isActive: true, isPlaceholderName: false, tracksStock: true, canBeSource: true });
    const all = list.ok ? list.data : [];
    expect(all.find((l: { type: string }) => l.type === 'restaurant')).toMatchObject({ tracksStock: false, canBeSource: false });
    expect(all.find((l: { type: string }) => l.type === 'market')).toMatchObject({ tracksStock: false, canBeSource: true });
    expect(fields(await createLocation(w.ctx.admin, { idempotencyKey: key(), name: '  пекарня ', type: 'cex' }))).toHaveProperty('name');
  });

  it('переименование снимает «название-заготовка» и пишется в журнал; отключённой нет в активных, но есть в полном списке', async () => {
    expect(code(await updateLocation(w.ctx.admin, { id: w.loc.rest1, name: 'Чайхана' }))).toBe('OK');
    const list = await listLocations(w.ctx.admin, {});
    expect(list.ok && list.data.find((l: { id: string }) => l.id === w.loc.rest1)).toMatchObject({ name: 'Чайхана', isPlaceholderName: false });
    expect((await changes(w.loc.rest1))[0]).toMatchObject({ entity: 'location', action: 'update', before: expect.objectContaining({ name: 'Ресторан 1' }), after: expect.objectContaining({ name: 'Чайхана' }) });
    expect(code(await setLocationActive(w.ctx.admin, { id: w.loc.rest2, active: false }))).toBe('OK');
    const active = await listLocations(w.ctx.rest1, { activeOnly: true, types: ['restaurant'] });
    expect(active.ok && active.data.map((l: { id: string }) => l.id)).toEqual([w.loc.rest1]);
    const full = await listLocations(w.ctx.admin, { types: ['restaurant'] });
    expect(full.ok && full.data).toHaveLength(2);
  });

  it('FORBIDDEN для всех, кроме админа', async () => {
    for (const ctx of [w.ctx.purchaser, w.ctx.warehouse, w.ctx.rest1]) {
      expect(code(await createLocation(ctx, { idempotencyKey: key(), name: 'X', type: 'cex' }))).toBe('FORBIDDEN');
      expect(code(await updateLocation(ctx, { id: w.loc.rest1, name: 'X' }))).toBe('FORBIDDEN');
      expect(code(await setLocationActive(ctx, { id: w.loc.rest1, active: false }))).toBe('FORBIDDEN');
    }
  });
});

describe('товары (§6)', () => {
  it('название уникально без учёта регистра и лишних пробелов; 1–120 символов', async () => {
    expect(fields(await createProduct(w.ctx.admin, product({ name: '  РИС  ' })))).toHaveProperty('name');
    expect(fields(await createProduct(w.ctx.admin, product({ name: 'x'.repeat(121) })))).toHaveProperty('name');
    expect(fields(await createProduct(w.ctx.admin, product({ name: '   ' })))).toHaveProperty('name');
    const ok = await createProduct(w.ctx.admin, product({ name: '  Сахар   песок ' }));
    const list = await listProducts(w.ctx.warehouse, {});
    expect(list.ok && list.data.find((p: { id: string }) => ok.ok && p.id === ok.data.id)?.name).toBe('Сахар песок');
    expect(fields(await createProduct(w.ctx.admin, product({ name: 'сахар ПЕСОК' })))).toHaveProperty('name');
  });

  it('единица, до 3 упаковок с числом > 0, «штуки и вес» только у кг, «откуда» — склад, цех или Маркет', async () => {
    expect(code(await createProduct(w.ctx.admin, product({ baseUnit: 'box' })))).toBe('VALIDATION');
    const four = [1, 2, 3, 4].map((i) => ({ name: `уп${i}`, factor: i }));
    expect(code(await createProduct(w.ctx.admin, product({ packUnits: four })))).toBe('VALIDATION');
    expect(code(await createProduct(w.ctx.admin, product({ packUnits: [{ name: 'мешок', factor: 0 }] })))).toBe('VALIDATION');
    expect(fields(await createProduct(w.ctx.admin, product({ baseUnit: 'l', hasPieces: true })))).toHaveProperty('hasPieces');
    expect(fields(await createProduct(w.ctx.admin, product({ supplyLocationId: w.loc.rest1 })))).toHaveProperty('supplyLocationId');
    const ok = await createProduct(w.ctx.admin, product({ baseUnit: 'kg', hasPieces: true, isMeat: true, supplyLocationId: w.loc.market, packUnits: [{ name: 'ящик', factor: 12.5 }], group: 'Мясо' }));
    expect(code(ok)).toBe('OK');
  });

  it('закупщик быстро добавляет с пометкой «проверить»; админ исправляет — пометка снята, старое имя в журнале', async () => {
    const quick = await createProduct(w.ctx.purchaser, product({ name: 'Зира' }));
    const id = quick.ok ? quick.data.id : '';
    const listed = await listProducts(w.ctx.admin, { activeOnly: true });
    expect(listed.ok && listed.data.find((p: { id: string }) => p.id === id)).toMatchObject({ needsReview: true, isActive: true });
    expect(code(await updateProduct(w.ctx.admin, { id, name: 'Зира молотая' }))).toBe('OK');
    const after = await listProducts(w.ctx.admin, {});
    expect(after.ok && after.data.find((p: { id: string }) => p.id === id)).toMatchObject({ name: 'Зира молотая', needsReview: false });
    const log = await getDb().select().from(changeLog).where(and(eq(changeLog.entityId, id), eq(changeLog.action, 'update')));
    expect(log[0]).toMatchObject({ before: expect.objectContaining({ name: 'Зира' }), after: expect.objectContaining({ name: 'Зира молотая' }) });
    expect(code(await setProductActive(w.ctx.admin, { id, active: false }))).toBe('OK');
    const active = await listProducts(w.ctx.purchaser, { activeOnly: true });
    expect(active.ok && active.data.some((p: { id: string }) => p.id === id)).toBe(false);
  });

  it('повтор отправки — тот же товар; FORBIDDEN: менеджер не создаёт, закупщик не правит и не отключает', async () => {
    const input = product({ name: 'Мука' });
    const first = await createProduct(w.ctx.admin, input);
    const again = await createProduct(w.ctx.admin, input);
    expect(again.ok && first.ok && again.data.id).toBe(first.ok && first.data.id);
    expect(again.ok && again.replayed).toBe(true);
    expect(code(await createProduct(w.ctx.rest1, product()))).toBe('FORBIDDEN');
    expect(code(await createProduct(w.ctx.warehouse, product()))).toBe('FORBIDDEN');
    expect(code(await updateProduct(w.ctx.purchaser, { id: w.products.rice, name: 'Рис 2' }))).toBe('FORBIDDEN');
    expect(code(await setProductActive(w.ctx.purchaser, { id: w.products.rice, active: false }))).toBe('FORBIDDEN');
  });
});

describe('поставщики (§6)', () => {
  it('название уникально так же; телефон и заметка; закупщик — «проверить»; правка и отключение админом; повтор — тот же', async () => {
    expect(fields(await createSupplier(w.ctx.admin, { idempotencyKey: key(), name: ' мясной   ДВОР ' }))).toHaveProperty('name');
    const input = { idempotencyKey: key(), name: 'Рынок — Ахмед, мясо', phone: '+998 90 000-00-00', note: 'ряд 3' };
    const first = await createSupplier(w.ctx.purchaser, input);
    const again = await createSupplier(w.ctx.purchaser, input);
    expect(again.ok && first.ok && again.data.id).toBe(first.ok && first.data.id);
    const id = first.ok ? first.data.id : '';
    const list = await listSuppliers(w.ctx.purchaser, { activeOnly: true });
    expect(list.ok && list.data.find((s: { id: string }) => s.id === id)).toMatchObject({ phone: '+998 90 000-00-00', note: 'ряд 3', needsReview: true });
    expect(code(await updateSupplier(w.ctx.admin, { id, note: null }))).toBe('OK');
    expect(code(await setSupplierActive(w.ctx.admin, { id, active: false }))).toBe('OK');
    const active = await listSuppliers(w.ctx.admin, { activeOnly: true });
    expect(active.ok && active.data.some((s: { id: string }) => s.id === id)).toBe(false);
    expect(code(await createSupplier(w.ctx.rest1, { idempotencyKey: key(), name: 'X' }))).toBe('FORBIDDEN');
    expect(code(await updateSupplier(w.ctx.purchaser, { id, name: 'Y' }))).toBe('FORBIDDEN');
    expect(code(await setSupplierActive(w.ctx.purchaser, { id, active: true }))).toBe('FORBIDDEN');
  });
});

describe('минимальный остаток (§6)', () => {
  it('пара «товар × склад или цех»; пусто — не следим; ресторан — нельзя; шт — целое', async () => {
    expect(code(await setMinStock(w.ctx.admin, { productId: w.products.rice, locationId: w.loc.warehouse, minQty: 10.5 }))).toBe('OK');
    expect(code(await setMinStock(w.ctx.purchaser, { productId: w.products.lambMeat, locationId: w.loc.cex, minQty: 3 }))).toBe('OK');
    const list = await listMinStock(w.ctx.admin, {});
    expect(list.ok && list.data).toEqual(expect.arrayContaining([{ productId: w.products.rice, locationId: w.loc.warehouse, minQty: 10.5 }]));
    expect(code(await setMinStock(w.ctx.admin, { productId: w.products.rice, locationId: w.loc.rest1, minQty: 1 }))).toBe('VALIDATION');
    expect(code(await setMinStock(w.ctx.admin, { productId: w.products.water, locationId: w.loc.warehouse, minQty: 1.5 }))).toBe('VALIDATION');
    expect(code(await setMinStock(w.ctx.admin, { productId: w.products.rice, locationId: w.loc.warehouse, minQty: null }))).toBe('OK');
    const own = await listMinStock(w.ctx.cex, {});
    expect(own.ok && own.data).toEqual([{ productId: w.products.lambMeat, locationId: w.loc.cex, minQty: 3 }]);
    expect(code(await listMinStock(w.ctx.cex, { locationId: w.loc.warehouse }))).toBe('FORBIDDEN');
    expect(code(await setMinStock(w.ctx.rest1, { productId: w.products.rice, locationId: w.loc.warehouse, minQty: 1 }))).toBe('FORBIDDEN');
    expect(code(await setMinStock(w.ctx.warehouse, { productId: w.products.rice, locationId: w.loc.warehouse, minQty: 1 }))).toBe('FORBIDDEN');
  });
});

describe('настройки (§16)', () => {
  it('админ меняет пояс, валюту и пороги с проверкой; каждое изменение — строка журнала', async () => {
    const before = await getSettings();
    expect(before).toMatchObject({ timezone: WORLD_TIMEZONE, currency: 'RUB', currencySymbol: '₽' });
    expect(before.thresholds.priceGrowthGoodsPct).toBe(3);
    const r = await updateSettings(w.ctx.admin, { timezone: 'Europe/Moscow', thresholds: { priceGrowthGoodsPct: 5, receiveDeadlineHours: 12 } });
    expect(r.ok && r.data).toMatchObject({ timezone: 'Europe/Moscow', thresholds: expect.objectContaining({ priceGrowthGoodsPct: 5, receiveDeadlineHours: 12, priceGrowthMeatPct: 1 }) });
    const log = await getDb().select().from(changeLog).where(eq(changeLog.entity, 'settings'));
    expect(log.at(-1)).toMatchObject({ action: 'update', actorUserId: w.ctx.admin.actor.userId, before: expect.objectContaining({ timezone: WORLD_TIMEZONE }) });
    expect(fields(await updateSettings(w.ctx.admin, { thresholds: { priceGrowthMeatPct: 101 } }))).toHaveProperty(['thresholds.priceGrowthMeatPct']);
    expect(fields(await updateSettings(w.ctx.admin, { thresholds: { duplicateWindowDays: 0 } }))).toHaveProperty(['thresholds.duplicateWindowDays']);
    expect(fields(await updateSettings(w.ctx.admin, { thresholds: { receiveDeadlineHours: -1 } }))).toHaveProperty(['thresholds.receiveDeadlineHours']);
    expect(fields(await updateSettings(w.ctx.admin, { timezone: 'Mars/Olympus' }))).toHaveProperty('timezone');
    expect(code(await updateSettings(w.ctx.purchaser, { currency: 'UZS' }))).toBe('FORBIDDEN');
    expect((await getSettings()).thresholds.priceGrowthMeatPct).toBe(1);
  });
});
