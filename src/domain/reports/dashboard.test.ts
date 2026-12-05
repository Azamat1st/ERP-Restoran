import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument, postMovements } from '@/domain/ledger';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { ship } from '@/domain/movement';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { getAdminDashboard, presetPeriod, runReport } from './index';

// §12 «Панель», истории 17, 28, 86, 87: панель только админу; период по умолчанию — вчера по поясу бизнеса (Ташкент, UTC+5).
let w: World;
const T0 = new Date('2026-12-04T07:40:00Z'); // 4 декабря, 12:40 в Ташкенте
const NEXT_DAY = new Date('2026-12-05T07:40:00Z');
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

type Buy = { product?: Id; qty: number; price: number; to?: Id; noReceipt?: boolean; photoTakenAt?: Date };

/** «Купил сам» в точку (по умолчанию ресторан 1): цена в копейках за единицу, чек = сумма строк. */
async function buy(b: Buy): Promise<Id> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: b.noReceipt ? 'goods' : 'receipt', takenAt: b.photoTakenAt });
  return data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: b.to ?? w.loc.rest1, invoiceNumber: null, noReceipt: b.noReceipt ?? false, receiptTotal: b.noReceipt ? null : b.qty * b.price,
    totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: b.product ?? w.products.rice, qty: b.qty, unit: null, pricePerUnit: b.price, priceConfirmed: true }],
    photos: [{ fileId: photo, role: b.noReceipt ? 'goods' : 'receipt' }], clientCreatedAt: w.ctx.purchaser.now.toISOString() })).documentId;
}

async function receive(ctx: Ctx, documentId: Id, qty: number): Promise<Id> {
  const sheet = data(await getBlindSheet(ctx, { documentId }));
  return data(await confirmReceipt(ctx, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: ctx.now.toISOString(),
    lines: [{ lineId: sheet.lines[0].lineId, productId: sheet.lines[0].productId, qty }] })).receiptId;
}

const ZERO_TILES = { receivedValue: 0, receiptsCount: 0, shortageValue: 0, surplusValue: 0, priceGrowthCount: 0, priceGrowthMaxPct: null,
  openAlerts: 0, oldestOpenMinutes: null, inTransit: 0, overdue: 0, writtenOffValue: 0, withoutTask: 0, withoutReceipt: 0, photoFlagged: 0,
  unsignedShipments: 0, byAdmin: 0 };

describe('getAdminDashboard: доступ и период', () => {
  it('сотрудник любой роли получает FORBIDDEN (история 17)', async () => {
    for (const ctx of [w.ctx.purchaser, w.ctx.warehouse, w.ctx.cex, w.ctx.rest1, w.ctx.market]) {
      const res = await getAdminDashboard(ctx, {});
      expect(res.ok ? 'OK' : res.error.code, ctx.actor.role).toBe('FORBIDDEN');
    }
  });

  it('права проверяются раньше входа: сотрудник с неверным периодом получает FORBIDDEN, а не VALIDATION', async () => {
    const res = await getAdminDashboard(w.ctx.warehouse, { from: '2026-12-05', to: '2026-12-01', locationId: 'не uuid' });
    expect(res.ok ? 'OK' : res.error.code).toBe('FORBIDDEN');
    const admin = await getAdminDashboard(w.ctx.admin, { from: '2026-12-05', to: '2026-12-01' });
    expect(admin.ok ? 'OK' : admin.error.code).toBe('VALIDATION');
  });

  it('первые дни: плитки «0», таблицы пусты, график — 30 нулевых дней до конца периода (история 87)', async () => {
    const d = data(await getAdminDashboard(w.ctx.admin, { from: '2026-12-01', to: '2026-12-04' }));
    expect(d.tiles).toEqual(ZERO_TILES);
    expect(d.pending).toEqual([]);
    expect(d.byLocation).toEqual([]);
    expect(d.byProduct).toEqual([]);
    expect(d.daily).toHaveLength(30);
    expect(d.daily[0]).toEqual({ date: '2026-11-05', receivedValue: 0, shortageValue: 0 });
    expect(d.daily[29]).toEqual({ date: '2026-12-04', receivedValue: 0, shortageValue: 0 });
  });

  it('без периода — вчера по поясу бизнеса: приёмка 4-го видна 5-го, а «сегодня» 5-го пусто', async () => {
    // 50 кг риса по 40 ₽, принято 45 кг: принято на 45 × 40 = 1 800 ₽.
    await receive(w.ctx.rest1, await buy({ qty: 50, price: 4000 }), 45);
    w.setNow(NEXT_DAY);
    const d = data(await getAdminDashboard(w.ctx.admin, {}));
    expect(d.period).toEqual({ from: '2026-12-04', to: '2026-12-04' });
    expect(d.tiles).toMatchObject({ receivedValue: 180000, receiptsCount: 1 });
    const today = data(await getAdminDashboard(w.ctx.admin, { from: '2026-12-05', to: '2026-12-05' }));
    expect(today.tiles).toMatchObject({ receivedValue: 0, receiptsCount: 0 });
  });

  it('быстрые периоды: сегодня, вчера, 7 дней, 30 дней, месяц с первого числа', () => {
    expect(presetPeriod('today', '2026-12-05')).toEqual({ from: '2026-12-05', to: '2026-12-05' });
    expect(presetPeriod('yesterday', '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-11-30' });
    expect(presetPeriod('7d', '2026-12-05')).toEqual({ from: '2026-11-29', to: '2026-12-05' });
    expect(presetPeriod('30d', '2026-12-05')).toEqual({ from: '2026-11-06', to: '2026-12-05' });
    expect(presetPeriod('month', '2026-12-05')).toEqual({ from: '2026-12-01', to: '2026-12-05' });
  });
});

const DAY = { from: '2026-12-04', to: '2026-12-04' };
const minutes = (m: number) => new Date(T0.getTime() + m * 60_000);

describe('getAdminDashboard: плитки, таблицы, график', () => {
  it('«Ждут вашего решения» — открытые тревоги, старые сверху; плитка — число и сколько открыта самая старая', async () => {
    await receive(w.ctx.rest1, await buy({ qty: 50, price: 4000 }), 45);
    w.setNow(minutes(30));
    await receive(w.ctx.rest2, await buy({ qty: 20, price: 4000, to: w.loc.rest2 }), 15);
    w.setNow(minutes(60));
    const d = data(await getAdminDashboard(w.ctx.admin, DAY));
    expect(d.pending.map((a) => [a.type, a.location?.id])).toEqual([['receipt_discrepancy', w.loc.rest1], ['receipt_discrepancy', w.loc.rest2]]);
    expect(d.tiles).toMatchObject({ openAlerts: 2, oldestOpenMinutes: 60 });
  });

  it('минус и плюс — из «Плюсов и минусов»: плитка, красная точка, «Товары за период», график за день', async () => {
    // 50 кг риса по 40 ₽ в ресторан 1, пришло 45: минус 5 × 40 = 200 ₽, вне допуска.
    await receive(w.ctx.rest1, await buy({ qty: 50, price: 4000 }), 45);
    const d = data(await getAdminDashboard(w.ctx.admin, DAY));
    expect(d.tiles).toMatchObject({ shortageValue: 20000, surplusValue: 0, receivedValue: 180000 });
    expect(d.byLocation).toEqual([expect.objectContaining({ locationId: w.loc.rest1, receivedValue: 180000, shortageValue: 20000, red: true })]);
    expect(d.byProduct).toEqual([expect.objectContaining({ productId: w.products.rice, receivedQty: 45, receivedValue: 180000, shortageValue: 20000,
      shortageQty: 5, lastPrice: 4000 })]);
    expect(d.daily.find((x) => x.date === '2026-12-04')).toEqual({ date: '2026-12-04', receivedValue: 180000, shortageValue: 20000 });
  });

  it('«Отгружено ₽» — по цене оценки (§9): средняя цена закупок за 30 дней, взвешенная по количеству', async () => {
    // Закупки риса: 10 кг по 40 ₽ и 30 кг по 60 ₽ → оценка (400 + 1 800) / 40 = 55 ₽; отгружено со склада 2 кг → 110 ₽.
    await buy({ qty: 10, price: 4000, to: w.loc.warehouse });
    await buy({ qty: 30, price: 6000, to: w.loc.warehouse });
    await withTx((tx) => createDocument(tx, w.ctx.warehouse, { type: 'transfer', kind: 'by_request', status: 'in_transit',
      locationId: w.loc.warehouse, fromLocationId: w.loc.warehouse, toLocationId: w.loc.rest1, idempotencyKey: randomUUID(),
      lines: [{ productId: w.products.rice, qty: 2 }] }));
    const d = data(await getAdminDashboard(w.ctx.admin, DAY));
    expect(d.byLocation).toEqual([expect.objectContaining({ locationId: w.loc.warehouse, shippedValue: 11000 })]);
  });

  it('«Списано ₽» — из «Плюсов и минусов»: плитка и столбец «Точки за период»', async () => {
    // 10 кг риса по 40 ₽ на склад; списано 1,5 кг → 1,5 × 40 = 60 ₽.
    await buy({ qty: 10, price: 4000, to: w.loc.warehouse });
    await withTx((tx) => createDocument(tx, w.ctx.warehouse, { type: 'write_off', kind: null, status: 'posted', locationId: w.loc.warehouse,
      fromLocationId: w.loc.warehouse, reasonCode: 'other', reasonText: 'Испорчен', idempotencyKey: randomUUID(),
      lines: [{ productId: w.products.rice, qty: 1.5 }] }));
    const d = data(await getAdminDashboard(w.ctx.admin, DAY));
    expect(d.tiles.writtenOffValue).toBe(6000);
    expect(d.byLocation).toEqual([expect.objectContaining({ locationId: w.loc.warehouse, writtenOffValue: 6000 })]);
  });

  it('выбранный товар сужает плитки, тревоги и точки', async () => {
    await receive(w.ctx.rest1, await buy({ qty: 50, price: 4000 }), 45);
    await receive(w.ctx.rest1, await buy({ product: w.products.milk, qty: 10, price: 1200 }), 10);
    const d = data(await getAdminDashboard(w.ctx.admin, { ...DAY, productId: w.products.milk }));
    expect(d.tiles).toMatchObject({ receivedValue: 12000, receiptsCount: 1, shortageValue: 0, openAlerts: 0 });
    expect(d.pending).toEqual([]);
    expect(d.byLocation).toEqual([expect.objectContaining({ locationId: w.loc.rest1, receivedValue: 12000, red: false })]);
  });

  it('закупка без задачи и без чека с фото не с камеры; в пути, после срока — просрочено (история 28)', async () => {
    await buy({ qty: 10, price: 4000, noReceipt: true, photoTakenAt: minutes(-180) });
    const d = data(await getAdminDashboard(w.ctx.admin, DAY));
    expect(d.tiles).toMatchObject({ withoutTask: 1, withoutReceipt: 1, photoFlagged: 1, inTransit: 1, overdue: 0 });
    w.setNow(minutes(4 * 24 * 60));
    // «Не принято вовремя» — входящие со сроком в периоде: период накрывает срок приёмки.
    const later = data(await getAdminDashboard(w.ctx.admin, { from: '2026-12-04', to: '2026-12-07' }));
    expect(later.tiles).toMatchObject({ inTransit: 1, overdue: 1 });
    expect(later.byLocation).toEqual([expect.objectContaining({ locationId: w.loc.rest1, overdue: 1, red: true })]);
  });
});

describe('«Принято ₽»: отгрузка между точками — по цене оценки (§9 «для отгрузок»)', () => {
  it('отчёт received и панель дают ресторану одну сумму: принятое количество × цена оценки', async () => {
    await buy({ to: w.loc.warehouse, qty: 10, price: 12_000 }); // цена оценки риса — 120 ₽ за кг
    w.setNow(new Date(T0.getTime() + 60 * 60_000));
    const shipped = data(await ship(w.ctx.warehouse, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
      lines: [{ productId: w.products.rice, qty: 4 }], reasonCode: null, reasonText: 'на банкет', photoIds: [], carrier: { unsignedReason: 'грузчик ушёл' },
      overdraftConfirmed: true, clientCreatedAt: w.ctx.warehouse.now.toISOString() }));
    await receive(w.ctx.rest1, shipped.documentId, 4);
    const period = { from: '2026-12-04', to: '2026-12-04' };
    const report = data(await runReport(w.ctx.admin, { reportId: 'received', filters: { period, location: w.loc.rest1 } }));
    expect(report.rows.map((r) => r.value)).toEqual([48_000]);
    expect(report.totals).toEqual({ value: 48_000 });
    const dash = data(await getAdminDashboard(w.ctx.admin, period));
    expect(dash.byLocation.find((l) => l.locationId === w.loc.rest1)?.receivedValue).toBe(48_000);
  });
});

describe('плитка «Операции „выполнил админ“» равна строкам журнала по её ссылке (§12)', () => {
  it('считает строки журнала с меткой byAdmin за дни периода; точка — точка документа, как в журнале', async () => {
    const admin = { ...w.ctx.admin, actingLocationId: w.loc.warehouse };
    await withTx(async (tx) => {
      const doc = await createDocument(tx, admin, { type: 'output', kind: null, status: 'posted', locationId: w.loc.warehouse,
        lines: [{ productId: w.products.rice, qty: 5 }, { productId: w.products.water, qty: 3 }], idempotencyKey: randomUUID() });
      await postMovements(tx, { documentId: doc.id });
    });
    data(await ship(admin, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
      lines: [{ productId: w.products.rice, qty: 1 }], reasonCode: null, reasonText: 'на банкет', photoIds: [], carrier: { unsignedReason: 'грузчик ушёл' },
      overdraftConfirmed: true, clientCreatedAt: admin.now.toISOString() }));
    const period = { from: '2026-12-04', to: '2026-12-04' };
    // Те же фильтры, что пишет ссылка плитки (journalPeriodHref): с 00:00 первого дня по 23:59 последнего, метка byAdmin.
    const journalRows = async (location: Id | null) => data(await runReport(w.ctx.admin, { reportId: 'journal',
      filters: { interval: { from: '2026-12-04T00:00', to: '2026-12-04T23:59' }, location, flag: 'byAdmin' } })).rows.length;
    const tile = async (locationId: Id | null) => data(await getAdminDashboard(w.ctx.admin, { ...period, locationId })).tiles.byAdmin;

    expect(await tile(null)).toBe(3); // выпуск — 2 строки, отгрузка — 1
    expect(await tile(null)).toBe(await journalRows(null));
    expect(await tile(w.loc.warehouse)).toBe(3);
    expect(await tile(w.loc.rest1)).toBe(0); // отгрузка в ресторан записана складом: в журнале ресторана её нет
    expect(await tile(w.loc.rest1)).toBe(await journalRows(w.loc.rest1));
  });
});
