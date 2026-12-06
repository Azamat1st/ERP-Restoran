import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { REPORT_IDS } from '@/domain/reports';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { countMyTasks, FIRST_ROUND_GROUP, getAdminDashboard, getProjectsMap, listMyTasks, listReportGroups, runReport } from './index';

// «Обзор сети»: «Карта проектов» (U-19, M-91), группы «Руководителям» (U-20, M-92), товарная часть «Сравнения ресторанов».
let w: World;
const T0 = new Date('2026-12-04T07:40:00Z'); // 4 декабря, 12:40 в Ташкенте
const NEXT_DAY = new Date('2026-12-05T07:40:00Z');
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

async function buy(to: Id, qty: number, price: number): Promise<Id> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  return data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: to, invoiceNumber: null, noReceipt: false, receiptTotal: qty * price, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty, unit: null, pricePerUnit: price, priceConfirmed: true }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: w.ctx.purchaser.now.toISOString() })).documentId;
}

async function receive(ctx: Ctx, documentId: Id, qty: number) {
  const sheet = data(await getBlindSheet(ctx, { documentId }));
  data(await confirmReceipt(ctx, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: ctx.now.toISOString(),
    lines: [{ lineId: sheet.lines[0].lineId, productId: sheet.lines[0].productId, qty }] }));
}

describe('getProjectsMap', () => {
  it('сотруднику любой роли — FORBIDDEN', async () => {
    for (const ctx of [w.ctx.purchaser, w.ctx.rest1, w.ctx.warehouse]) {
      const r = await getProjectsMap(ctx);
      expect(r.ok ? 'ok' : r.error.code).toBe('FORBIDDEN');
    }
  });

  it('все активные точки по порядку «рестораны, Маркет, склад, цех»; склад и цех — без денег', async () => {
    w.setNow(NEXT_DAY);
    const map = data(await getProjectsMap(w.ctx.admin));
    expect(map.date).toBe('2026-12-04');
    expect(map.tiles.map((t) => t.type)).toEqual(['restaurant', 'restaurant', 'market', 'warehouse', 'cex']);
    for (const t of map.tiles.filter((x) => x.type === 'warehouse' || x.type === 'cex')) {
      expect(t.goods.receivedValue).toBeNull();
      expect(t.goods.shortageValue).toBeNull();
    }
    expect(map.tiles.filter((t) => t.type === 'warehouse' || t.type === 'cex').every((t) => t.money === null)).toBe(true);
    expect(map.tiles.filter((t) => t.type === 'restaurant' || t.type === 'market').every((t) => t.money !== null && t.money.revenue === 0)).toBe(true);
    expect(map.mainCash).toBe(0);
  });

  it('цифры за вчера: принято 45 кг по 40 ₽, минус 200 ₽ вне допуска — красная плитка; ждущая закупка — «ждёт приёмки»', async () => {
    await receive(w.ctx.rest1, await buy(w.loc.rest1, 50, 4000), 45);
    await buy(w.loc.rest2, 10, 1000);
    w.setNow(NEXT_DAY);
    const map = data(await getProjectsMap(w.ctx.admin));
    const rest1 = map.tiles.find((t) => t.locationId === w.loc.rest1)!;
    const rest2 = map.tiles.find((t) => t.locationId === w.loc.rest2)!;
    expect(rest1.goods).toMatchObject({ receivedCount: 1, receivedValue: 180000, shortageValue: 20000, awaiting: 0, red: true });
    expect(rest2.goods).toMatchObject({ receivedCount: 0, awaiting: 1, receivedValue: 0 });
  });
});

describe('«Руководителям»: группы', () => {
  it('каждый отчёт первого круга с группой лежит ровно в одной группе; копий справочников, журнала и тревог в группах нет', () => {
    const groups = listReportGroups(w.ctx.admin);
    const placed = groups.flatMap((g) => g.reports.map((r) => r.id));
    expect(new Set(placed).size).toBe(placed.length);
    for (const id of Object.keys(FIRST_ROUND_GROUP)) expect(placed, id).toContain(id);
    for (const hidden of ['journal', 'alerts', 'suggestions', 'users', 'workers', 'locations', 'products', 'suppliers', 'min_stock', 'my_purchases', 'my_history', 'my_requests']) {
      expect(REPORT_IDS).toContain(hidden);
      expect(placed, hidden).not.toContain(hidden);
    }
  });

  it('порядок групп — REPORT_GROUPS; пустых групп нет; сотрудник без доступа не видит чужих отчётов', () => {
    const order = listReportGroups(w.ctx.admin).map((g) => g.group);
    expect(order).toEqual(['money', 'debts', 'payroll', 'goods', 'purchasing', 'control'].filter((g) => order.includes(g as never)));
    expect(listReportGroups(w.ctx.admin).every((g) => g.reports.length > 0)).toBe(true);
    expect(listReportGroups(w.ctx.rest1).flatMap((g) => g.reports.map((r) => r.id))).not.toContain('purchasers');
  });
});

describe('locations_compare (товарная часть)', () => {
  it('строка на ресторан и Маркет: принято и минус те же, что на карте проектов; склад в сравнение не входит', async () => {
    await receive(w.ctx.rest1, await buy(w.loc.rest1, 50, 4000), 45);
    const period = { from: '2026-12-04', to: '2026-12-04' };
    const report = data(await runReport(w.ctx.admin, { reportId: 'locations_compare', filters: { period } }));
    expect(report.rows.map((r) => r.location)).not.toContain('Склад');
    const row = report.rows.find((r) => r.id === w.loc.rest1);
    expect(row).toMatchObject({ receiptsCount: 1, receivedValue: 180000, shortageValue: 20000 });
    expect(report.totals).toMatchObject({ receivedValue: 180000, shortageValue: 20000 });
    const denied = await runReport(w.ctx.rest1, { reportId: 'locations_compare', filters: { period } });
    expect(denied.ok).toBe(false);
  });
});

describe('«Обзор сети»: число = строки по ссылке', () => {
  it('плитки «Принято» и «Расхождения» равны итогам отчётов, на которые они ведут', async () => {
    await receive(w.ctx.rest1, await buy(w.loc.rest1, 50, 4000), 45);
    const period = { from: '2026-12-04', to: '2026-12-04' };
    const dash = data(await getAdminDashboard(w.ctx.admin, period));
    const received = data(await runReport(w.ctx.admin, { reportId: 'received', filters: { period } }));
    const pm = data(await runReport(w.ctx.admin, { reportId: 'pluses_minuses', filters: { period } }));
    expect(dash.tiles.receivedValue).toBe(180000);
    expect(received.totals).toEqual({ value: dash.tiles.receivedValue });
    expect(JSON.stringify(pm.totals)).toContain(String(dash.tiles.shortageValue));
  });

  it('число на чёрной карточке — «Ждут решения» — равно длине списка по её ссылке /tasks?group=decide', async () => {
    await receive(w.ctx.rest1, await buy(w.loc.rest1, 50, 4000), 45);
    const count = await countMyTasks(w.ctx.admin, { group: 'decide' });
    const list = data(await listMyTasks(w.ctx.admin, { group: 'decide' }));
    expect(count).toBeGreaterThan(0);
    expect(list.items.length).toBe(count);
  });
});
