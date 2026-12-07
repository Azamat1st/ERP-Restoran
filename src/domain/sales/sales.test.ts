import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { changeLog } from '@/db/schema';
import { withTx } from '@/domain/platform';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { submitPurchase } from '@/domain/purchasing';
import { normName } from '@/domain/catalog';
import { addSalesWorld, SALES_WORLD_CUSTOMER, SALES_WORLD_PRICES } from '@/testkit/salesWorld';
import { createCustomer, customerPricesAt, getCustomer, getCustomerPrices, listCustomers, setCustomerActive, setCustomerPrices, updateCustomer } from './index';

// Часы мира: 10.12.2026 12:00 в Ташкенте (пояс мира) — «сегодня» = 2026-12-10.
const NOW = new Date('2026-12-10T07:00:00Z');
const TODAY = '2026-12-10';
let w: World;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
});

const newCustomer = (ctx: World['ctx'][keyof World['ctx']], extra: Record<string, unknown> = {}) =>
  createCustomer(ctx, { idempotencyKey: randomUUID(), name: '[демо] Покупатель 2', inn: '123456789', ...extra });
const pricesAt = (customerId: string, date: string) =>
  withTx((tx) => customerPricesAt(tx, { customerId, productIds: [w.products.rice, w.products.water], date }));

describe('справочник покупателей', () => {
  it('гл. бухгалтер и учредитель заводят покупателя; срок оплаты по умолчанию 7 дней; запись в change_log', async () => {
    const byChief = await newCustomer(w.ctx.chief);
    expect(byChief.ok).toBe(true);
    if (!byChief.ok) return;
    const got = await getCustomer(w.ctx.admin, { id: byChief.data.id });
    expect(got.ok && got.data).toMatchObject({ name: '[демо] Покупатель 2', inn: '123456789', paymentDays: 7, isActive: true });
    const log = await getDb().select().from(changeLog).where(and(eq(changeLog.entity, 'customer'), eq(changeLog.entityId, byChief.data.id)));
    expect(log.map((l) => l.action)).toEqual(['create']);
    expect((await newCustomer(w.ctx.admin, { name: 'Покупатель 3', inn: null, paymentDays: 14 })).ok).toBe(true);
  });

  it.each(['rest1', 'market', 'warehouse', 'purchaser', 'ipacc', 'cashman'] as const)('%s — FORBIDDEN на заведение, правку и список', async (role) => {
    expect(await newCustomer(w.ctx[role])).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    const created = await newCustomer(w.ctx.chief);
    if (!created.ok) throw new Error('setup');
    expect(await updateCustomer(w.ctx[role], { id: created.data.id, paymentDays: 3 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await setCustomerActive(w.ctx[role], { id: created.data.id, active: false })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    // склад и Маркет — точки-источники отгрузки (таск 08): им список действующих покупателей открыт, справочник — нет
    if (role !== 'market' && role !== 'warehouse') expect(await listCustomers(w.ctx[role], {})).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('повтор ключа тем же автором — тот же покупатель; чужим автором — CONFLICT', async () => {
    const key = randomUUID();
    const first = await createCustomer(w.ctx.chief, { idempotencyKey: key, name: 'Покупатель 4' });
    const again = await createCustomer(w.ctx.chief, { idempotencyKey: key, name: 'Покупатель 4' });
    expect(again).toMatchObject({ ok: true, replayed: true, data: { id: first.ok ? first.data.id : 'x' } });
    expect(await createCustomer(w.ctx.admin, { idempotencyKey: key, name: 'Покупатель 5' }))
      .toMatchObject({ ok: false, error: { code: 'CONFLICT', messageKey: 'ledger.idempotencyKeyTaken' } });
    expect((await listCustomers(w.ctx.chief, {})).ok && (await listCustomers(w.ctx.chief, {}))).toMatchObject({ data: [{ name: 'Покупатель 4' }] });
  });

  it('имя и ИНН: пустое имя, занятое имя без учёта регистра, ИНН не из цифр и занятый ИНН — VALIDATION', async () => {
    await newCustomer(w.ctx.chief);
    expect(await newCustomer(w.ctx.chief, { name: '   ' })).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { name: 'errors.field.required' } } });
    expect(await newCustomer(w.ctx.chief, { name: '[ДЕМО]  покупатель 2', inn: null })).toMatchObject({ ok: false, error: { fields: { name: 'sales.err.nameTaken' } } });
    expect(await newCustomer(w.ctx.chief, { name: 'Другой', inn: '12AB56789' })).toMatchObject({ ok: false, error: { fields: { inn: 'sales.err.innInvalid' } } });
    expect(await newCustomer(w.ctx.chief, { name: 'Другой', inn: '1234 56789' })).toMatchObject({ ok: false, error: { fields: { inn: 'sales.err.innTaken' } } });
    expect(await newCustomer(w.ctx.chief, { name: 'Другой', inn: null, paymentDays: 400 })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('правка и отключение пишутся в change_log; список «только активные» без отключённых', async () => {
    const created = await newCustomer(w.ctx.chief);
    if (!created.ok) throw new Error('setup');
    expect(await updateCustomer(w.ctx.chief, { id: created.data.id, phone: '+998 90 000 00 00', paymentDays: 10 })).toMatchObject({ ok: true });
    expect(await setCustomerActive(w.ctx.admin, { id: created.data.id, active: false })).toMatchObject({ ok: true });
    const got = await getCustomer(w.ctx.chief, { id: created.data.id });
    expect(got.ok && got.data).toMatchObject({ phone: '+998 90 000 00 00', paymentDays: 10, inn: '123456789', isActive: false });
    const log = await getDb().select().from(changeLog).where(and(eq(changeLog.entity, 'customer'), eq(changeLog.entityId, created.data.id)));
    expect(log.map((l) => l.action).sort()).toEqual(['create', 'deactivate', 'update']);
    expect(await listCustomers(w.ctx.chief, { activeOnly: true })).toMatchObject({ ok: true, data: [] });
  });
});

describe('цены покупателю', () => {
  it('учредитель утверждает цены; гл. бухгалтер, склад и Маркет — FORBIDDEN', async () => {
    const { customerId } = await addSalesWorld(w);
    const input = () => ({ idempotencyKey: randomUUID(), customerId, validFrom: TODAY, lines: [{ productId: w.products.milk, price: 9_000 }] });
    expect(await setCustomerPrices(w.ctx.admin, input())).toMatchObject({ ok: true, data: { count: 1 } });
    for (const role of ['chief', 'warehouse', 'market', 'purchaser'] as const) {
      expect(await setCustomerPrices(w.ctx[role], input()), role).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
  });

  it('дата начала раньше сегодня, нулевая цена и повтор товара в пакете — VALIDATION', async () => {
    const { customerId } = await addSalesWorld(w);
    const base = { customerId, validFrom: TODAY, lines: [{ productId: w.products.rice, price: 1 }] };
    expect(await setCustomerPrices(w.ctx.admin, { ...base, idempotencyKey: randomUUID(), validFrom: '2026-12-09' }))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { validFrom: 'sales.err.pastPrice' } } });
    expect(await setCustomerPrices(w.ctx.admin, { ...base, idempotencyKey: randomUUID(), lines: [{ productId: w.products.rice, price: 0 }] }))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await setCustomerPrices(w.ctx.admin, { ...base, idempotencyKey: randomUUID(), lines: [{ productId: w.products.rice, price: 1 }, { productId: w.products.rice, price: 2 }] }))
      .toMatchObject({ ok: false, error: { fields: { lines: 'sales.err.duplicateProduct' } } });
  });

  it('повтор ключа учредителем — replayed без новых строк; тот же ключ у второго учредителя — CONFLICT', async () => {
    const { customerId } = await addSalesWorld(w);
    const input = { idempotencyKey: randomUUID(), customerId, validFrom: TODAY, lines: [{ productId: w.products.rice, price: 20_000 }, { productId: w.products.milk, price: 9_000 }] };
    expect(await setCustomerPrices(w.ctx.admin, input)).toMatchObject({ ok: true, data: { count: 2 } });
    expect(await setCustomerPrices(w.ctx.admin, input)).toMatchObject({ ok: true, replayed: true, data: { count: 2 } });
    expect(await setCustomerPrices(w.ctx.admin2, input)).toMatchObject({ ok: false, error: { code: 'CONFLICT', messageKey: 'ledger.idempotencyKeyTaken' } });
  });

  it('цена на дату — последняя строка с датой начала не позже даты; null снимает товар с продажи', async () => {
    const { customerId } = await addSalesWorld(w);
    expect(await pricesAt(customerId, TODAY)).toEqual(new Map([[w.products.rice, 15_000], [w.products.water, 8_000]]));
    await setCustomerPrices(w.ctx.admin, { idempotencyKey: randomUUID(), customerId, validFrom: '2026-12-15', lines: [{ productId: w.products.rice, price: 17_500 }] });
    w.setNow(new Date(NOW.getTime() + 60_000));
    await setCustomerPrices(w.ctx.admin, { idempotencyKey: randomUUID(), customerId, validFrom: '2026-12-20', lines: [{ productId: w.products.water, price: null }] });
    expect(await pricesAt(customerId, '2026-12-14')).toEqual(new Map([[w.products.rice, 15_000], [w.products.water, 8_000]]));
    expect(await pricesAt(customerId, '2026-12-15')).toEqual(new Map([[w.products.rice, 17_500], [w.products.water, 8_000]]));
    expect(await pricesAt(customerId, '2026-12-20')).toEqual(new Map([[w.products.rice, 17_500]]));
    // Вторая правка того же дня поверх первой: действует более поздняя.
    w.setNow(new Date(NOW.getTime() + 120_000));
    await setCustomerPrices(w.ctx.admin, { idempotencyKey: randomUUID(), customerId, validFrom: '2026-12-15', lines: [{ productId: w.products.rice, price: 16_000 }] });
    expect((await pricesAt(customerId, '2026-12-16')).get(w.products.rice)).toBe(16_000);
  });

  it('экран цен: бухгалтер видит цены без закупочных и правки, учредитель — с ними; ресторан — FORBIDDEN', async () => {
    const { customerId } = await addSalesWorld(w);
    await setCustomerPrices(w.ctx.admin, { idempotencyKey: randomUUID(), customerId, validFrom: '2026-12-12', lines: [{ productId: w.products.rice, price: 17_000 }] });
    const chief = await getCustomerPrices(w.ctx.chief, { customerId });
    expect(chief).toMatchObject({ ok: true, data: { canEdit: false, products: null, today: TODAY } });
    if (!chief.ok) return;
    const rice = chief.data.lines.find((l) => l.productId === w.products.rice);
    expect(rice).toMatchObject({ price: SALES_WORLD_PRICES.rice, upcoming: { price: 17_000, validFrom: '2026-12-12' }, approvedByName: 'Админ 1' });
    expect(chief.data.lines.map((l) => l.productName)).toEqual(['Вода', 'Рис']);
    const admin = await getCustomerPrices(w.ctx.admin, { customerId });
    expect(admin.ok && admin.data.canEdit).toBe(true);
    expect(admin.ok && admin.data.products?.map((p) => p.name)).toContain('Молоко');
    expect(await getCustomerPrices(w.ctx.rest1, { customerId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});

describe('условия ревью 07', () => {
  it('повтор «Утвердить цены» тем же ключом — replayed раньше проверок даты и дублей', async () => {
    const { customerId } = await addSalesWorld(w);
    const k = randomUUID();
    const lines = [{ productId: w.products.rice, price: 20_000 }];
    expect(await setCustomerPrices(w.ctx.admin, { idempotencyKey: k, customerId, validFrom: TODAY, lines })).toMatchObject({ ok: true, data: { count: 1 } });
    w.setNow(new Date('2026-12-11T07:00:00Z')); // назавтра дата начала уже «в прошлом»
    expect(await setCustomerPrices(w.ctx.admin, { idempotencyKey: k, customerId, validFrom: TODAY, lines })).toMatchObject({ ok: true, replayed: true, data: { count: 1 } });
    expect(await setCustomerPrices(w.ctx.admin, { idempotencyKey: k, customerId, validFrom: TODAY, lines: [...lines, ...lines] }))
      .toMatchObject({ ok: true, replayed: true });
  });

  it('два одновременных createCustomer с одним ключом — оба ok, один покупатель', async () => {
    const k = randomUUID();
    const [a, b] = await Promise.all([1, 2].map(() => createCustomer(w.ctx.chief, { idempotencyKey: k, name: '[демо] Одновременный' })));
    expect(a.ok && b.ok).toBe(true);
    expect(a.ok && b.ok && a.data.id === b.data.id).toBe(true);
    expect((await listCustomers(w.ctx.chief, {})).ok && (await listCustomers(w.ctx.chief, {}))).toMatchObject({ data: [{ name: '[демо] Одновременный' }] });
  });

  it('мир покупателей датирован часами мира, имя-ключ — доменным normName', async () => {
    w.setNow(new Date('2026-12-01T05:00:00Z'));
    await addSalesWorld(w);
    const [row] = (await getDb().execute(sql`SELECT created_at, name_norm FROM customers`)).rows as { created_at: Date; name_norm: string }[];
    expect(new Date(row.created_at).toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(row.name_norm).toBe(normName(SALES_WORLD_CUSTOMER.name));
  });
});

describe('«Подставить закупочные» (таск 24)', () => {
  /** Закупка риса на склад: `qty` кг по `price` за кг. */
  const buyRice = async (qty: number, price: number) => {
    const r = await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.warehouse,
      invoiceNumber: null, noReceipt: false, receiptTotal: qty * price, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.rice, qty, unit: null, pricePerUnit: price, priceConfirmed: true }],
      photos: [{ fileId: await fakePhoto(w.ctx.purchaser), role: 'receipt' }], clientCreatedAt: NOW.toISOString() });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
  };

  it('закупочная — средняя цена закупок, взвешенная по количеству; у товара без закупок — null', async () => {
    const { customerId } = await addSalesWorld(w);
    await buyRice(10, 90_000);
    await buyRice(30, 100_000);
    const admin = await getCustomerPrices(w.ctx.admin, { customerId });
    if (!admin.ok) throw new Error(admin.error.code);
    const purchase = new Map((admin.data.products ?? []).map((p) => [p.name, p.purchasePrice]));
    // (10 × 90 000 + 30 × 100 000) / 40 = 97 500
    expect(purchase.get('Рис')).toBe(97_500);
    expect(purchase.has('Молоко')).toBe(true);
    expect(purchase.get('Молоко')).toBeNull();
  });
});
