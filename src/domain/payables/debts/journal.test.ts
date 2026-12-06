// Журнал закупок (таск 14, решения 7–9 части C): поиск, «Итог / Оплачено / Остаток», «Требуется сверка» (В8), срок оплаты вручную,
// «в прошлый раз»; условия ревью таска 11: проверка id в карточке, живые связи с выдачей, одна подпись «N закупок».
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { translator } from '@/domain/catalog/translate';
import { postOpeningBalance } from '@/domain/money';
import type { Ctx } from '@/domain/platform/types';
import { cancelPurchase, correctPurchase, getPurchaseBootstrap, submitPurchase } from '@/domain/purchasing';
import { exportReport, runReport } from '@/domain/reports';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { purchasesCountText } from '../advances/purchasesCount';
import { advanceTotalsOf, applyBankPayment, confirmAdvanceReceived, getPurchaseAdvance, getPurchasePayment, getSupplierDebts, issueAdvance, reversePaymentBySource,
  setInvoiceDueDate } from '../index';

let w: World;
const k = () => crypto.randomUUID();
const MIN = 60_000;
const DAY = 86_400_000;
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};
const db = () => getDb();
const errOf = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? null : r.error ?? null);
const later = (minutes: number) => w.setNow(new Date(w.ctx.purchaser.now.getTime() + minutes * MIN));
const one = async (q: ReturnType<typeof sql>) => (await db().execute(q)).rows[0] as Record<string, unknown>;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'main_cash' }, amount: 50_000_000 }));
});

type Buy = { total: number; method: 'advance' | 'debt'; invoiceNumber?: string | null; productId?: string; supplierId?: string };
async function purchaseInput(o: Buy, ctx: Ctx = w.ctx.purchaser) {
  const photo = await fakePhoto(ctx, { purpose: 'receipt' });
  return { idempotencyKey: k(), kind: 'self' as const, supplierId: o.supplierId ?? w.suppliers.meatYard, toLocationId: w.loc.warehouse, invoiceNumber: o.invoiceNumber ?? null,
    noReceipt: false, receiptTotal: o.total, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: o.method,
    lines: [{ productId: o.productId ?? w.products.rice, qty: 1, pricePerUnit: o.total, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' as const }],
    clientCreatedAt: ctx.now.toISOString() };
}
const buy = async (o: Buy, ctx: Ctx = w.ctx.purchaser) => must(await submitPurchase(ctx, await purchaseInput(o, ctx))).documentId;
const correct = async (documentId: string, o: Buy) => must(await correctPurchase(w.ctx.purchaser, { documentId, purchase: await purchaseInput(o), reason: 'правка суммы' }));
const invoiceOf = async (documentId: string) =>
  String((await one(sql`select id from supplier_debt_entries where kind = 'invoice' and document_id = ${documentId}::uuid order by revision desc limit 1`)).id);
/** Оплата по накладной закупки (как строка выписки, разнесённая на эту накладную); возвращает id строки выписки. */
async function pay(documentId: string, amount: number) {
  const invoiceEntryId = await invoiceOf(documentId);
  const lineId = k();
  await db().transaction((tx) => applyBankPayment(tx as never, w.ctx.chief, { lineId, supplierId: w.suppliers.meatYard, legalEntityId: null, amount,
    allocations: [{ invoiceEntryId, amount }] }));
  return lineId;
}
async function rows(ctx: Ctx, reportId: 'purchases' | 'my_purchases' | 'advances', filters: Record<string, unknown> = {}) {
  const r = await runReport(ctx, { reportId, filters });
  if (!r.ok) throw new Error(`${reportId}: ${r.error.code}`);
  return r.data;
}
const ids = async (ctx: Ctx, reportId: 'purchases' | 'my_purchases', filters: Record<string, unknown>) => (await rows(ctx, reportId, filters)).rows.map((r) => r.documentId).sort();
const rowOf = async (documentId: string) => (await rows(w.ctx.chief, 'purchases')).rows.find((r) => r.documentId === documentId);
async function received(amount = 5_000_000) {
  const adv = must(await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, amount, source: 'main_cash' }));
  must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }));
  return adv.advanceId;
}

describe('поиск журнала (R35)', () => {
  it('часть номера накладной без пробелов, дефисов и регистра; товар в строках; наш номер целиком; пустой ввод — всё', async () => {
    const p1 = await buy({ total: 100_000, method: 'debt', invoiceNumber: 'НК-Юг 7' });
    const p2 = await buy({ total: 50_000, method: 'debt', productId: w.products.water });
    const water = String((await one(sql`select name from products where id = ${w.products.water}::uuid`)).name);
    const number = String((await one(sql`select number from documents where id = ${p2}::uuid`)).number);
    expect(await ids(w.ctx.chief, 'purchases', { search: 'нк юг' })).toEqual([p1]);
    expect(await ids(w.ctx.chief, 'purchases', { search: 'НКЮГ-7' })).toEqual([p1]);
    expect(await ids(w.ctx.chief, 'purchases', { search: water.slice(1, 4).toUpperCase() })).toEqual([p2]);
    expect(await ids(w.ctx.chief, 'purchases', { search: number })).toEqual([p2]);
    expect(await ids(w.ctx.purchaser, 'my_purchases', { search: 'нкюг' })).toEqual([p1]);
    expect(await ids(w.ctx.chief, 'purchases', { search: '' })).toEqual([p1, p2].sort());
  });
});

describe('итог / оплачено / остаток (R36)', () => {
  it('долг — по оплатам накладной, подотчёт — потрачено; итоги таблицы; у закупщика колонок нет, к отчёту и выгрузке доступа нет', async () => {
    await received();
    const pa = await buy({ total: 120_000, method: 'advance' });
    const pd = await buy({ total: 100_000, method: 'debt' });
    await pay(pd, 40_000);
    expect(await rowOf(pa)).toMatchObject({ total: 120_000, paid: 120_000, remaining: 0 });
    expect(await rowOf(pd)).toMatchObject({ total: 100_000, paid: 40_000, remaining: 60_000 });
    expect((await rows(w.ctx.chief, 'purchases')).totals).toMatchObject({ total: 220_000, paid: 160_000, remaining: 60_000 });
    for (const ctx of [w.ctx.purchaser, w.ctx.rest1, w.ctx.ipacc]) {
      expect((await runReport(ctx, { reportId: 'purchases', filters: {} })).ok).toBe(false);
      expect((await exportReport(ctx, { reportId: 'purchases', filters: {} })).ok).toBe(false);
    }
    const mine = (await rows(w.ctx.purchaser, 'my_purchases')).rows;
    expect(mine).toHaveLength(2);
    for (const r of mine) expect(Object.keys(r)).not.toEqual(expect.arrayContaining(['total']));
  });

  it('блок «Оплата» карточки: учредитель, гл. бухгалтер и автор; управляющий — FORBIDDEN; кнопка срока — только бухгалтеру и учредителю', async () => {
    const pd = await buy({ total: 100_000, method: 'debt' });
    await pay(pd, 30_000);
    const invoiceDate = String((await one(sql`select business_date::text as d from supplier_debt_entries where id = ${await invoiceOf(pd)}::uuid`)).d);
    expect(must(await getPurchasePayment(w.ctx.chief, { documentId: pd }))).toMatchObject({ method: 'debt', total: 100_000, paid: 30_000, remaining: 70_000,
      invoiceEntryId: await invoiceOf(pd), invoiceDate, canChangeDue: true });
    expect(must(await getPurchasePayment(w.ctx.purchaser, { documentId: pd }))).toMatchObject({ remaining: 70_000, canChangeDue: false });
    expect(errOf(await getPurchasePayment(w.ctx.rest1, { documentId: pd }))?.code).toBe('FORBIDDEN');
    expect(errOf(await getPurchasePayment(w.ctx.purchaser2, { documentId: pd }))?.code).toBe('FORBIDDEN');
    expect(errOf(await getPurchasePayment(w.ctx.chief, { documentId: 'nope' }))?.code).toBe('VALIDATION');
  });

  it('роль без денег товара по id не отличает закупку от прочего: один ответ на любой id (ревью 14)', async () => {
    const pd = await buy({ total: 100_000, method: 'debt' });
    for (const ctx of [w.ctx.rest1, w.ctx.cashman, w.ctx.ipacc]) {
      expect(errOf(await getPurchasePayment(ctx, { documentId: pd }))?.code).toBe('FORBIDDEN');
      expect(errOf(await getPurchasePayment(ctx, { documentId: k() }))?.code).toBe('FORBIDDEN');
    }
  });
});

describe('«Требуется сверка» (В8)', () => {
  it('частичная оплата — да; сумма уменьшилась после полной оплаты — да; оплачено полностью без правок — нет; фильтр по метке', async () => {
    const partial = await buy({ total: 100_000, method: 'debt' });
    const clean = await buy({ total: 100_000, method: 'debt' });
    const changed = await buy({ total: 100_000, method: 'debt' });
    later(1);
    await pay(partial, 40_000);
    await pay(clean, 100_000);
    await pay(changed, 100_000);
    later(1);
    await correct(changed, { total: 80_000, method: 'debt' });
    expect(await rowOf(changed)).toMatchObject({ total: 80_000, paid: 80_000, remaining: 0 });
    expect((await rowOf(partial))?.flags).toContain('needsReconcile');
    expect((await rowOf(changed))?.flags).toContain('needsReconcile');
    expect((await rowOf(clean))?.flags).not.toContain('needsReconcile');
    expect(await ids(w.ctx.chief, 'purchases', { flag: 'needsReconcile' })).toEqual([partial, changed].sort());
  });

  it('оплату отменили, закупку исправили, оплатили заново полностью — метки нет (ревью 14)', async () => {
    const p = await buy({ total: 100_000, method: 'debt' });
    later(1);
    const line = await pay(p, 100_000);
    later(1);
    await db().transaction((tx) => reversePaymentBySource(tx as never, { sourceKind: 'bank_line', sourceId: line, at: w.ctx.chief.now }));
    later(2);
    await correct(p, { total: 80_000, method: 'debt' });
    later(3);
    await pay(p, 80_000);
    expect(await rowOf(p)).toMatchObject({ total: 80_000, paid: 80_000, remaining: 0 });
    expect((await rowOf(p))?.flags ?? []).not.toContain('needsReconcile');
    expect(must(await getPurchasePayment(w.ctx.chief, { documentId: p }))?.needsReconcile).toBe(false);
  });
});

describe('срок оплаты вручную (R37)', () => {
  const dueIn = (days: number) => new Date(w.ctx.chief.now.getTime() + days * DAY).toISOString().slice(0, 10);
  const dueOf = async (documentId: string) => {
    const view = must(await getSupplierDebts(w.ctx.chief));
    const invoiceEntryId = await invoiceOf(documentId);
    return view.suppliers.flatMap((s) => s.invoices).find((i) => i.entryId === invoiceEntryId)?.dueDate;
  };

  it('гл. бухгалтер ставит срок, он виден в долгах и переживает исправление; закупщик и управляющий — FORBIDDEN; повтор ключа', async () => {
    const pd = await buy({ total: 100_000, method: 'debt' });
    const invoiceEntryId = await invoiceOf(pd);
    const input = { idempotencyKey: k(), invoiceEntryId, dueDate: dueIn(40) };
    expect(errOf(await setInvoiceDueDate(w.ctx.purchaser, input))?.code).toBe('FORBIDDEN');
    expect(errOf(await setInvoiceDueDate(w.ctx.rest1, input))?.code).toBe('FORBIDDEN');
    expect(must(await setInvoiceDueDate(w.ctx.chief, input))).toEqual({ replayed: false });
    expect(must(await setInvoiceDueDate(w.ctx.chief, input))).toEqual({ replayed: true });
    expect(errOf(await setInvoiceDueDate(w.ctx.admin, input))).toMatchObject({ code: 'CONFLICT', messageKey: 'ledger.idempotencyKeyTaken' });
    expect(await dueOf(pd)).toBe(dueIn(40));
    later(1);
    await correct(pd, { total: 90_000, method: 'debt' });
    expect(await invoiceOf(pd)).not.toBe(invoiceEntryId);
    expect(await dueOf(pd)).toBe(dueIn(40));
  });

  it('срок раньше даты накладной — VALIDATION; оплаченная накладная — CONFLICT', async () => {
    const pd = await buy({ total: 100_000, method: 'debt' });
    const early = await setInvoiceDueDate(w.ctx.chief, { idempotencyKey: k(), invoiceEntryId: await invoiceOf(pd), dueDate: '2000-01-01' });
    expect(errOf(early)).toMatchObject({ code: 'VALIDATION', messageKey: 'debts.err.dueBeforeInvoice' });
    await pay(pd, 100_000);
    const paid = await setInvoiceDueDate(w.ctx.chief, { idempotencyKey: k(), invoiceEntryId: await invoiceOf(pd), dueDate: dueIn(10) });
    expect(errOf(paid)).toMatchObject({ code: 'CONFLICT', messageKey: 'debts.err.invoicePaid' });
  });
});

describe('«в прошлый раз» (R38)', () => {
  it('справочник закупщика несёт поставщика последней закупки товара', async () => {
    await buy({ total: 10_000, method: 'debt' });
    later(1);
    await buy({ total: 12_000, method: 'debt', supplierId: w.suppliers.dairy });
    const dairy = String((await one(sql`select name from suppliers where id = ${w.suppliers.dairy}::uuid`)).name);
    const refs = must(await getPurchaseBootstrap(w.ctx.purchaser)).priceRefs;
    expect(refs[w.products.rice]).toMatchObject({ lastPrice: 12_000, lastSupplierName: dairy });
    expect(refs[w.products.water]).toBeUndefined();
  });
});

describe('условия ревью таска 11', () => {
  it('карточка: не-uuid в getPurchaseAdvance — VALIDATION, а не поломка', async () => {
    expect(errOf(await getPurchaseAdvance(w.ctx.chief, { documentId: 'nope' }))?.code).toBe('VALIDATION');
  });

  it('«N закупок» и фильтр по выдаче считают только живые связи: отменённая и исправленная на «Долг» закупки уходят из счётчика и списка', async () => {
    const advanceId = await received();
    const live = await buy({ total: 120_000, method: 'advance' });
    const cancelled = await buy({ total: 30_000, method: 'advance' });
    const toDebt = await buy({ total: 10_000, method: 'advance' });
    must(await cancelPurchase(w.ctx.purchaser, { documentId: cancelled, reason: 'ошиблись поставщиком' }));
    await correct(toDebt, { total: 10_000, method: 'debt' });
    const t = (await db().transaction((tx) => advanceTotalsOf(tx as never, [advanceId]))).get(advanceId);
    expect(t).toMatchObject({ spent: 120_000, purchases: 1 });
    expect(await ids(w.ctx.chief, 'purchases', { advance: advanceId })).toEqual([live]);
    expect(await ids(w.ctx.purchaser, 'my_purchases', { advance: advanceId })).toEqual([live]);
    expect((await rows(w.ctx.chief, 'advances')).rows[0]?.purchases).toMatchObject({ text: '1 закупка' });
  });

  it('подпись «N закупок» строит одна функция на языке читателя', async () => {
    const ru = await translator('ru');
    expect([1, 3, 5].map((n) => purchasesCountText(ru, 'ru', n))).toEqual(['1 закупка', '3 закупки', '5 закупок']);
    expect(purchasesCountText(await translator('uz'), 'uz', 2)).toContain('2');
  });
});
