// Таск 11, ревью тасков 07 и 09: деньги в движке отчётов (D07), «Мои заявки» — по точке (D09), статус заявки в отчёте — по строкам.
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { createUser } from '@/domain/identity';
import { closeRequestRemainder, createRequest } from '@/domain/movement';
import type { Ctx, Id } from '@/domain/platform/types';
import { listTasks, submitPurchase } from '@/domain/purchasing';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { exportReport, getReportMeta, listReports, runReport, type ReportId } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const DAY = { from: '2026-12-05', to: '2026-12-05' };
const key = () => randomUUID();
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const rows = async (ctx: Ctx, reportId: ReportId, filters: Record<string, unknown> = {}) =>
  data(await runReport(ctx, { reportId, filters: { period: DAY, ...filters } })).rows;

async function sheetOf(ctx: Ctx, reportId: ReportId): Promise<ExcelJS.Worksheet> {
  const result = data(await exportReport(ctx, { reportId, filters: { period: DAY } }));
  const chunks: Uint8Array[] = [];
  const reader = result.stream.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
  return wb.worksheets[0];
}
const headerOf = async (ctx: Ctx, reportId: ReportId): Promise<unknown[]> => ((await sheetOf(ctx, reportId)).getRow(1).values as unknown[]).filter(Boolean);
/** Первые ячейки строк листа: «Итого» — строка итогов. */
const firstCells = async (ctx: Ctx, reportId: ReportId) => {
  const sheet = await sheetOf(ctx, reportId);
  const out: unknown[] = [];
  sheet.eachRow((row) => out.push((row.values as unknown[])[1]));
  return out;
};

const request = (ctx: Ctx, lines: { productId: Id; qty: number }[]) =>
  createRequest(ctx, { idempotencyKey: key(), lines, urgent: false, urgentReason: null, note: null });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('D07 — колонки с деньгами', () => {
  it('у роли без денег итогов нет: ни на экране, ни строки «Итого» в выгрузке (все колонки с итогами — деньги)', async () => {
    const page = data(await runReport(w.ctx.rest1, { reportId: 'received', filters: { period: DAY } }));
    expect(page.totals).toBeNull();
    expect(await firstCells(w.ctx.rest1, 'received')).not.toContain('Итого');
    expect(data(await runReport(w.ctx.admin, { reportId: 'received', filters: { period: DAY } })).totals).toEqual({ value: 0 });
    expect(await firstCells(w.ctx.admin, 'received')).toContain('Итого');
  });

  it('у менеджера в «Получено» нет колонки «Сумма» ни на экране, ни в выгрузке; у админа есть', async () => {
    const ids = (ctx: Ctx) => data(getReportMeta(ctx, { reportId: 'received' })).columns.map((c) => c.id);
    expect(ids(w.ctx.rest1)).not.toContain('value');
    expect(ids(w.ctx.admin)).toContain('value');
    expect(data(await runReport(w.ctx.rest1, { reportId: 'received', filters: { period: DAY } })).columns.map((c) => c.id)).not.toContain('value');
    expect(await headerOf(w.ctx.rest1, 'received')).not.toContain('Сумма');
    expect(await headerOf(w.ctx.admin, 'received')).toContain('Сумма');
  });
});

describe('D09 — «Мои заявки» своей точки', () => {
  it('второй менеджер точки видит заявку первого; менеджер чужой точки — нет; админ «Работать за точку» — ту же таблицу', async () => {
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }]));
    const second = data(await createUser(w.ctx.admin, { idempotencyKey: key(), fullName: 'Менеджер 2 [демо]', login: 'rest1b', role: 'point_manager',
      locationId: w.loc.rest1, locale: 'ru', tempPassword: 'Temp-pass-123' }));
    const secondCtx: Ctx = { ...w.ctx.rest1, actor: { ...w.ctx.rest1.actor, userId: second.userId, fullName: 'Менеджер 2 [демо]' } };
    expect((await rows(secondCtx, 'my_requests')).map((x) => x.requestId)).toEqual([r.requestId]);
    expect(await rows(w.ctx.rest2, 'my_requests')).toEqual([]);
    const actingAdmin: Ctx = { ...w.ctx.admin, actingLocationId: w.loc.rest1 };
    expect((await rows(actingAdmin, 'my_requests')).map((x) => x.requestId)).toEqual([r.requestId]);
  });
});

describe('requests — статус по строкам', () => {
  it('строки источника закрыты складом, последнюю купили позже → заявка в фильтре «Закрыта»', async () => {
    const r = data(await request(w.ctx.rest1, [{ productId: w.products.rice, qty: 10 }, { productId: w.products.milk, qty: 3 }]));
    data(await closeRequestRemainder(w.ctx.warehouse, { requestId: r.requestId, reason: 'нет на складе' }));
    const task = data(await listTasks(w.ctx.purchaser, {})).find((t) => t.requestNumber === r.number)!;
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.dairy, toLocationId: w.loc.rest1,
      invoiceNumber: null, noReceipt: false, receiptTotal: 3000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      lines: [{ productId: w.products.milk, qty: 3, pricePerUnit: 1000, taskIds: [task.id] }], photos: [{ fileId: photo, role: 'receipt' }],
      clientCreatedAt: T0.toISOString() }));
    const closed = await rows(w.ctx.admin, 'requests', { status: 'closed' });
    expect(closed.map((x) => x.requestId)).toEqual([r.requestId, r.requestId]);
    expect(closed.every((x) => x.status === 'closed')).toBe(true);
    expect(await rows(w.ctx.admin, 'requests', { status: 'in_progress' })).toEqual([]);
  });
});

describe('«Мои заявки» — отчёт точки', () => {
  it('нет в списке отчётов админа, но доступен ему за точку («Работать за точку»); у менеджера в списке есть', async () => {
    expect(listReports(w.ctx.admin).map((r) => r.id)).not.toContain('my_requests');
    expect(listReports(w.ctx.rest1).map((r) => r.id)).toContain('my_requests');
    const actingAdmin = { ...w.ctx.admin, actingLocationId: w.loc.rest1 };
    expect(getReportMeta(actingAdmin, { reportId: 'my_requests' }).ok).toBe(true);
    expect((await runReport(actingAdmin, { reportId: 'my_requests', filters: {} })).ok).toBe(true);
  });
});
