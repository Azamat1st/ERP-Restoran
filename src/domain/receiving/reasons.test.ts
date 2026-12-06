// Таск 12: причина расхождения из короткого списка (R31, решение 3 части C) — setDiscrepancyReasons, сравнение и решение по тревоге.
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { entityEvents } from '@/db/schema';
import { act, listAlerts } from '@/domain/alerts';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { runReport } from '@/domain/reports';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { confirmReceipt, getBlindSheet, getComparison, recount, setDiscrepancyReasons } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const code = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : `${r.error!.code}:${r.error!.messageKey ?? ''}`);
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const reasonEvents = async (discrepancyId: Id) => getDb().select().from(entityEvents)
  .where(and(eq(entityEvents.entityId, discrepancyId), eq(entityEvents.kind, 'reason_set')));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

/** «Купил сам» в ресторан 1: рис 50 кг и молоко 20 л; приняли рис 40 (вне допуска), молоко 20 (сошлось). */
async function receivedShort() {
  const ctx = w.ctx.purchaser;
  const photo = await fakePhoto(ctx, { purpose: 'receipt' });
  const documentId = data(await submitPurchase(ctx, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 50 * 4000 + 20 * 1000, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, lines: [{ productId: w.products.rice, qty: 50, pricePerUnit: 4000, priceConfirmed: true }, { productId: w.products.milk, qty: 20, pricePerUnit: 1000 }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
  const sheet = data(await getBlindSheet(w.ctx.rest1, { documentId }));
  const qty = (productId: Id) => (productId === w.products.rice ? 40 : 20);
  const r = data(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: T0.toISOString(),
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: qty(l.productId) })) }));
  return { documentId, receiptId: r.receiptId, first: r.comparison! };
}

const recountRice = async (ctx: Ctx, receiptId: Id, rice = 40) => data(await recount(ctx, { idempotencyKey: randomUUID(), receiptId,
  lines: [{ productId: w.products.rice, qty: rice }] })).comparison;

describe('setDiscrepancyReasons (R31)', () => {
  it('в окне пересчёта приёмщик причин не видит и не ставит (слепота); после пересчёта — ставит; чужая точка — FORBIDDEN', async () => {
    const { receiptId, first } = await receivedShort();
    expect(first).toMatchObject({ status: 'discrepancy', masked: true, canSetReasons: false, reasons: null });
    const line = { productId: w.products.rice, reasonCode: 'short_weight' as const };
    expect(code(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: first.discrepancyId!, lines: [line] }))).toBe('VALIDATION:receiving.err.reasonLine');
    const after = await recountRice(w.ctx.rest1, receiptId);
    expect(after).toMatchObject({ masked: false, canSetReasons: true, reasons: null });
    expect(code(await setDiscrepancyReasons(w.ctx.rest2, { discrepancyId: after.discrepancyId!, lines: [line] }))).toBe('FORBIDDEN:errors.forbidden');
    expect(code(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: after.discrepancyId!, lines: [line] }))).toBe('OK');
    expect(data(await getComparison(w.ctx.rest1, { receiptId })).reasons).toEqual({ lines: { [w.products.rice]: 'short_weight' }, comment: null });
  });

  it('строка в допуске — VALIDATION; «Другое» без комментария — VALIDATION; тот же набор повторно — без записи', async () => {
    const { receiptId } = await receivedShort();
    const d = (await recountRice(w.ctx.rest1, receiptId)).discrepancyId!;
    const milk = { productId: w.products.milk, reasonCode: 'damaged' as const };
    expect(code(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: d, lines: [milk] }))).toBe('VALIDATION:receiving.err.reasonLine');
    const other = { productId: w.products.rice, reasonCode: 'other' as const };
    expect(code(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: d, lines: [other] }))).toBe('VALIDATION:errors.validation');
    expect(code(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: d, lines: [other], comment: 'рассыпали' }))).toBe('OK');
    expect(code(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: d, lines: [other], comment: 'рассыпали' }))).toBe('OK');
    expect(await reasonEvents(d)).toHaveLength(1);
  });

  it('комментарий — из ввода как есть: пустое поле при «Другое» — VALIDATION; без «Другое» комментарий пуст в сравнении и отчёте', async () => {
    const { receiptId } = await receivedShort();
    const d = (await recountRice(w.ctx.rest1, receiptId)).discrepancyId!;
    const rice = (reasonCode: 'other' | 'short_weight') => [{ productId: w.products.rice, reasonCode }];
    data(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: d, lines: rice('other'), comment: 'рассыпали' }));
    expect(code(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: d, lines: rice('other'), comment: '' }))).toBe('VALIDATION:errors.validation');
    // Чип сменили с «Другое» на «Недовес», старый текст остался в поле — в карточку и отчёт он не попадает.
    data(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: d, lines: rice('short_weight'), comment: 'рассыпали' }));
    expect(data(await getComparison(w.ctx.rest1, { receiptId })).reasons).toEqual({ lines: { [w.products.rice]: 'short_weight' }, comment: null });
    const open = data(await runReport(w.ctx.admin, { reportId: 'discrepancies', filters: {} })).rows.find((r) => r.status === 'open');
    expect(open).toMatchObject({ reasons: ['short_weight'], reasonComment: null });
  });

  it('учредитель ставит причины и в окне; причины переживают пересчёт; прежнее расхождение — CONFLICT', async () => {
    const { receiptId, first } = await receivedShort();
    const line = { productId: w.products.rice, reasonCode: 'not_delivered' as const };
    expect(code(await setDiscrepancyReasons(w.ctx.admin, { discrepancyId: first.discrepancyId!, lines: [line] }))).toBe('OK');
    const after = await recountRice(w.ctx.rest1, receiptId);
    expect(after.reasons).toEqual({ lines: { [w.products.rice]: 'not_delivered' }, comment: null });
    expect(code(await setDiscrepancyReasons(w.ctx.admin, { discrepancyId: first.discrepancyId!, lines: [line] }))).toBe('CONFLICT:receiving.err.discrepancyClosed');
  });
});

describe('решение по расхождению требует причин (R31.1)', () => {
  it('без причины у строки вне допуска — VALIDATION reasonsMissing; с причиной — решение проходит', async () => {
    const { receiptId } = await receivedShort();
    const after = await recountRice(w.ctx.rest1, receiptId);
    const alerts = data(await listAlerts(w.ctx.admin, { type: ['receipt_discrepancy'], status: ['open'] })).items;
    expect(alerts).toHaveLength(1);
    expect(code(await act(w.ctx.admin, { alertId: alerts[0].id, actionId: 'write_off', comment: 'ок' }))).toBe('VALIDATION:receiving.err.reasonsMissing');
    data(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: after.discrepancyId!, lines: [{ productId: w.products.rice, reasonCode: 'short_weight' }] }));
    expect(code(await act(w.ctx.admin, { alertId: alerts[0].id, actionId: 'write_off', comment: 'ок' }))).toBe('OK');
  });

  it('в окне пересчёта учредителю маска не действует: без причин — VALIDATION reasonsMissing; с причиной — решение проходит', async () => {
    const { first } = await receivedShort();
    expect(first.masked).toBe(true);
    const [alert] = data(await listAlerts(w.ctx.admin, { type: ['receipt_discrepancy'], status: ['open'] })).items;
    expect(code(await act(w.ctx.admin, { alertId: alert.id, actionId: 'write_off', comment: 'ок' }))).toBe('VALIDATION:receiving.err.reasonsMissing');
    data(await setDiscrepancyReasons(w.ctx.admin, { discrepancyId: first.discrepancyId!, lines: [{ productId: w.products.rice, reasonCode: 'not_delivered' }] }));
    expect(code(await act(w.ctx.admin, { alertId: alert.id, actionId: 'write_off', comment: 'ок' }))).toBe('OK');
  });
});

describe('отчёт discrepancies: колонка причин (R31)', () => {
  it('у строки приёмки — выбранные причины и комментарий, у расхождения без причин — пусто', async () => {
    const { receiptId } = await receivedShort();
    const before = data(await runReport(w.ctx.admin, { reportId: 'discrepancies', filters: {} })).rows;
    expect(before.map((r) => r.reasons)).toEqual([[]]);
    const d = (await recountRice(w.ctx.rest1, receiptId)).discrepancyId!;
    data(await setDiscrepancyReasons(w.ctx.rest1, { discrepancyId: d, lines: [{ productId: w.products.rice, reasonCode: 'other' }], comment: 'рассыпали' }));
    const rows = data(await runReport(w.ctx.admin, { reportId: 'discrepancies', filters: {} })).rows;
    const open = rows.find((r) => r.status === 'open');
    expect(open).toMatchObject({ reasons: ['other'], reasonComment: 'рассыпали' });
  });
});
