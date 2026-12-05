// Журнал (§12, R18): «Кто вёз» у отгрузки без подписи грузчика — то, что записал отправитель (имя водителя), а не «—» (таск 12).
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { ship } from '@/domain/movement';
import { makeWorld, resetDb, type World } from '@/testkit';
import { exportReport, runReport } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z'); // 4 декабря, 12:40 в Ташкенте
const DRIVER = 'Водитель Бахтиёр, грузчик на обеде';
const FILTERS = { interval: { from: '2026-12-04T00:00', to: '2026-12-04T23:59' }, docType: 'transfer' };
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  data(await ship(w.ctx.warehouse, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
    lines: [{ productId: w.products.rice, qty: 4 }], reasonCode: null, reasonText: 'на банкет', photoIds: [], carrier: { unsignedReason: DRIVER },
    overdraftConfirmed: true, clientCreatedAt: T0.toISOString() }));
});

describe('журнал: «Кто вёз» у отгрузки без грузчика', () => {
  it('на экране — записанное отправителем, с меткой «без подписи грузчика»', async () => {
    const page = data(await runReport(w.ctx.admin, { reportId: 'journal', filters: FILTERS }));
    expect(page.rows.map((r) => [r.carrier, r.flags])).toEqual([[DRIVER, ['unsigned']]]);
  });

  it('в выгрузке .xlsx — то же в колонке «Кто вёз»', async () => {
    const res = await exportReport(w.ctx.admin, { reportId: 'journal', filters: FILTERS });
    if (!res.ok) throw new Error(res.error.code);
    const chunks: Uint8Array[] = [];
    const reader = res.data.stream.getReader();
    for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
    const sheet = wb.worksheets[0];
    const header = (sheet.getRow(1).values as unknown[]).map(String);
    const column = header.findIndex((h) => h === 'Кто вёз');
    expect(column).toBeGreaterThan(0);
    expect(String(sheet.getRow(2).getCell(column).value)).toBe(DRIVER);
  });
});
