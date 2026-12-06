// Накладная отгрузки покупателю файлом xlsx (решение 20 части A2B, R23): те же колонки, что у печати; цена и сумма — только при `seesMoney`.
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { addSalesWorld, SALES_WORLD_CUSTOMER, type SalesWorld } from '@/testkit/salesWorld';
import { createSale, saleInvoiceXlsx } from './index';

const NOW = new Date('2026-12-10T07:00:00Z');
let w: World;
let s: SalesWorld;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
  s = await addSalesWorld(w);
});

async function sellRice(qty: number): Promise<Id> {
  const r = await createSale(w.ctx.warehouse, { idempotencyKey: randomUUID(), customerId: s.customerId, lines: [{ productId: w.products.rice, qty }],
    carrierText: '[демо] Водитель', note: null, overdraftConfirmed: true, clientCreatedAt: NOW.toISOString() });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.documentId;
}

/** Все ячейки листа строками — по строкам. */
async function cells(ctx: Ctx, documentId: Id): Promise<string[][]> {
  const r = await saleInvoiceXlsx(ctx, { documentId, locale: 'ru' });
  if (!r.ok) throw new Error(JSON.stringify(r));
  expect(r.data.filename).toMatch(/\.xlsx$/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(r.data.bytes) as unknown as ArrayBuffer);
  const rows: string[][] = [];
  wb.worksheets[0].eachRow((row) => { rows.push((row.values as unknown[]).slice(1).map((v) => (v === null || v === undefined ? '' : String(v)))); });
  return rows;
}

describe('saleInvoiceXlsx', () => {
  it('у приёмщика склада нет цены и суммы; у учредителя есть цена, сумма и итог (150 руб × 4 кг = 600)', async () => {
    const id = await sellRice(4);
    const plain = (await cells(w.ctx.warehouse, id)).flat();
    expect(plain).toContain('Рис');
    expect(plain.join(' ')).toContain(SALES_WORLD_CUSTOMER.name);
    expect(plain).not.toContain('Цена');
    expect(plain).not.toContain('Сумма');
    expect(plain).not.toContain('150');
    const full = (await cells(w.ctx.admin, id)).flat();
    expect(full).toEqual(expect.arrayContaining(['Цена', 'Сумма', '150', '600']));
  });

  it('чужая точка и бухгалтер ИП — FORBIDDEN; не отгрузка покупателю и неизвестный id — NOT_FOUND', async () => {
    const id = await sellRice(1);
    for (const ctx of [w.ctx.rest1, w.ctx.ipacc]) expect((await saleInvoiceXlsx(ctx, { documentId: id, locale: 'ru' })).ok, ctx.actor.role).toBe(false);
    const forbidden = await saleInvoiceXlsx(w.ctx.rest1, { documentId: id, locale: 'uz' });
    expect(!forbidden.ok && forbidden.error.code).toBe('FORBIDDEN');
    const missing = await saleInvoiceXlsx(w.ctx.admin, { documentId: randomUUID(), locale: 'ru' });
    expect(!missing.ok && missing.error.code).toBe('NOT_FOUND');
  });
});
