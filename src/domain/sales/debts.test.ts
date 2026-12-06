// Долг покупателя (таск 09; часть A2B, решения 16, 18): гашение «старые первыми» при чтении, просрочка до даты оплаты, аванс,
// поправка учредителя (A01); условия ревью 08 — срок от приёмки, фото накладной, выбор покупателя без реквизитов.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import type { Ctx, Id } from '@/domain/platform/types';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { addSalesWorld, SALES_WORLD_PRICES, type SalesWorld } from '@/testkit/salesWorld';
import { acceptSale, addCustomerDebtAdjustment, correctSale, createSale, getCustomerDebt, listCustomerOptions } from './index';

const RICE = SALES_WORLD_PRICES.rice;
let w: World;
let s: SalesWorld;
const key = () => randomUUID();
type R = { ok: boolean; error?: { code: string; messageKey?: string; fields?: Record<string, string> } };
const code = (r: R) => (r.ok ? 'OK' : r.error!.code);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
/** Часы мира на полдень дня `day` в поясе мира (UTC+5). */
const dayAt = (day: string) => w.setNow(new Date(`${day}T07:00:00Z`));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  dayAt('2026-12-01');
  s = await addSalesWorld(w);
});

/** Отгрузка риса со склада и приёмка покупателем сегодня (часы мира): принято `taken` кг. */
async function shipAccepted(qty: number, taken = qty): Promise<Id> {
  const ctx = w.ctx.warehouse;
  const { documentId } = data(await createSale(ctx, { idempotencyKey: key(), customerId: s.customerId, lines: [{ productId: w.products.rice, qty }],
    overdraftConfirmed: true, clientCreatedAt: ctx.now.toISOString() }));
  data(await acceptSale(ctx, { idempotencyKey: key(), documentId, expectedRevision: 1, acceptedOn: ctx.now.toISOString().slice(0, 10),
    lines: [{ productId: w.products.rice, qty: taken }], photoFileId: await fakePhoto(ctx, { purpose: 'invoice' }), clientCreatedAt: ctx.now.toISOString() }));
  return documentId;
}
const adjust = (ctx: Ctx, amountDelta: number, extra: Record<string, unknown> = {}) => addCustomerDebtAdjustment(ctx, {
  idempotencyKey: key(), customerId: s.customerId, amountDelta, businessDate: ctx.now.toISOString().slice(0, 10), reason: 'начальный долг', ...extra });
const position = async (documentId: Id) => data(await getCustomerDebt(w.ctx.chief, { customerId: s.customerId })).positions
  .find((p) => p.documentId === documentId);

describe('гашение «старые первыми»', () => {
  it('оплата гасит старую отгрузку, остаток — следующую; просрочка до даты оплаты; переплата — аванс', async () => {
    const a = await shipAccepted(10); // 01.12, срок 08.12, 150 000
    dayAt('2026-12-03');
    const b = await shipAccepted(5); // 03.12, срок 10.12, 75 000
    dayAt('2026-12-09');
    data(await adjust(w.ctx.admin, -160_000, { reason: 'ошибочный разнос' }));
    dayAt('2026-12-12');
    expect(await position(a)).toMatchObject({ amount: 10 * RICE, paid: 10 * RICE, remaining: 0, dueDate: '2026-12-08', paidOn: '2026-12-09', overdueDays: 1 });
    expect(await position(b)).toMatchObject({ amount: 5 * RICE, paid: 10_000, remaining: 65_000, dueDate: '2026-12-10', paidOn: null, overdueDays: 2 });
    let debt = data(await getCustomerDebt(w.ctx.chief, { customerId: s.customerId }));
    expect(debt).toMatchObject({ balance: 65_000, overdue: 65_000, advance: 0 });

    data(await adjust(w.ctx.admin, -100_000));
    expect(await position(b)).toMatchObject({ paid: 5 * RICE, remaining: 0, paidOn: '2026-12-12', overdueDays: 2 });
    debt = data(await getCustomerDebt(w.ctx.chief, { customerId: s.customerId }));
    expect(debt).toMatchObject({ balance: -35_000, overdue: 0, advance: 35_000 });
  });

  it('аванс гасит следующую отгрузку тем же правилом: оплачено датой аванса, просрочки нет', async () => {
    data(await adjust(w.ctx.admin, -50_000));
    dayAt('2026-12-02');
    const a = await shipAccepted(2); // 30 000
    expect(await position(a)).toMatchObject({ paid: 2 * RICE, remaining: 0, paidOn: '2026-12-01', overdueDays: 0 });
    expect(data(await getCustomerDebt(w.ctx.admin, { customerId: s.customerId }))).toMatchObject({ balance: -20_000, advance: 20_000 });
  });

  it('долг видят учредитель и гл. бухгалтер; склад, бухгалтер ИП и Маркет — FORBIDDEN', async () => {
    for (const ctx of [w.ctx.warehouse, w.ctx.ipacc, w.ctx.market, w.ctx.purchaser]) {
      expect(code(await getCustomerDebt(ctx, { customerId: s.customerId })), ctx.actor.role).toBe('FORBIDDEN');
    }
  });
});

describe('поправка долга (A01)', () => {
  it('только учредитель; причина, ненулевая сумма и дата не позже сегодня обязательны; повтор ключа — тот же, чужой автор — CONFLICT', async () => {
    expect(code(await adjust(w.ctx.chief, 10_000))).toBe('FORBIDDEN');
    expect(code(await adjust(w.ctx.warehouse, 10_000))).toBe('FORBIDDEN');
    expect(code(await adjust(w.ctx.admin, 10_000, { reason: 'ок' }))).toBe('VALIDATION');
    expect(code(await adjust(w.ctx.admin, 0))).toBe('VALIDATION');
    expect(code(await adjust(w.ctx.admin, 10_000, { businessDate: '2026-12-02' }))).toBe('VALIDATION');
    const k = key();
    const first = data(await adjust(w.ctx.admin, 10_000, { idempotencyKey: k }));
    const again = await adjust(w.ctx.admin, 10_000, { idempotencyKey: k });
    expect(again).toMatchObject({ ok: true, replayed: true, data: first });
    expect(code(await adjust(w.ctx.admin2, 10_000, { idempotencyKey: k }))).toBe('CONFLICT');
    const debt = data(await getCustomerDebt(w.ctx.admin, { customerId: s.customerId }));
    expect(debt).toMatchObject({ balance: 10_000 });
    expect(debt.positions).toEqual([expect.objectContaining({ kind: 'adjustment', amount: 10_000, dueDate: '2026-12-01', reason: 'начальный долг' })]);
  });
});

describe('условия ревью 08', () => {
  it('№2: приёмка «принято 0», потом исправление — срок позиции от даты приёмки, а не исправления', async () => {
    const id = await shipAccepted(10, 0);
    dayAt('2026-12-04');
    data(await correctSale(w.ctx.chief, { idempotencyKey: key(), documentId: id, expectedRevision: 2, lines: [{ productId: w.products.rice, qty: 5 }],
      reason: 'покупатель принял 5', overdraftConfirmed: true }));
    const rows = (await getDb().execute(sql`SELECT kind, due_date FROM customer_debt_entries WHERE sale_document_id = ${id}::uuid`)).rows;
    expect(rows).toEqual([{ kind: 'shipment', due_date: '2026-12-08' }]);
  });

  it('№3: к приёмке — только своё фото (общее правило `photosOwned`); чужой и несуществующий файл — отказ', async () => {
    const ctx = w.ctx.warehouse;
    const { documentId } = data(await createSale(ctx, { idempotencyKey: key(), customerId: s.customerId, lines: [{ productId: w.products.rice, qty: 1 }],
      overdraftConfirmed: true, clientCreatedAt: ctx.now.toISOString() }));
    const accept = async (photoFileId: Id) => acceptSale(ctx, { idempotencyKey: key(), documentId, expectedRevision: 1, acceptedOn: '2026-12-01',
      lines: [{ productId: w.products.rice, qty: 1 }], photoFileId, clientCreatedAt: ctx.now.toISOString() });
    const foreign = await accept(await fakePhoto(w.ctx.admin, { purpose: 'invoice' }));
    expect(foreign).toMatchObject({ ok: false, error: { code: 'VALIDATION', fields: { photoFileId: 'sales.err.photoNotYours' } } });
    expect(code(await accept(randomUUID()))).toBe('VALIDATION');
    expect(code(await accept(await fakePhoto(ctx, { purpose: 'invoice' })))).toBe('OK');
  });

  it('№5: выбор покупателя — только id и имя; складу, Маркету и бухгалтеру банка — да, ресторану и цеху — FORBIDDEN', async () => {
    for (const ctx of [w.ctx.warehouse, w.ctx.market, w.ctx.ipacc, w.ctx.chief]) {
      expect(data(await listCustomerOptions(ctx)), ctx.actor.role).toEqual([{ id: s.customerId, name: 'Покупатель 1' }]);
    }
    for (const ctx of [w.ctx.rest1, w.ctx.cex, w.ctx.purchaser]) expect(code(await listCustomerOptions(ctx)), ctx.actor.role).toBe('FORBIDDEN');
  });
});
