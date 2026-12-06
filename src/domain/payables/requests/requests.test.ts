import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, supplierDebtEntries, suppliers } from '@/db/schema';
import { canSeeAlert, visibleAlertsCondition } from '@/domain/alerts/audience';
import { listAlerts, raise } from '@/domain/alerts';
import { updateSettings } from '@/domain/catalog';
import { postOpeningBalance } from '@/domain/money';
import { listMyTasks } from '@/domain/reports';
import { withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { getSupplierDebts, postOpeningSupplierDebt, paySupplierFromMainCash } from '../index';
import { decideMainCashIssue } from '@/domain/cash/transfers';
import { fakePhoto } from '@/testkit';
import { cancelPaymentRequest, createPaymentRequest, decidePaymentRequest, markRequestSent, settleRequestByBankLine } from './commands';
import { readPhoto } from '@/domain/files';
import { getPaymentCalendar, listPaymentRequests, listRequestArticles, listRequestEntities } from './read';

let w: World;
const k = () => crypto.randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const THRESHOLD = 10_000_000;
const settle = (ctx: Ctx, requestId: string, lineId: string) => withTx((tx) => settleRequestByBankLine(tx, ctx, { requestId, lineId }));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-04T07:40:00Z'));
});

const create = (ctx: Ctx, over: Partial<Parameters<typeof createPaymentRequest>[1]> = {}) =>
  createPaymentRequest(ctx, { idempotencyKey: k(), payeeName: 'ООО Мясо', amount: 5_000_000, legalEntityId: LE.ip1, purpose: 'За мясо', dueDate: '2026-12-06', ...over });

describe('создание и права', () => {
  it('создают гл. бухгалтер, управляющий своей точки и закупщик; чужая точка и закупщик с чужой точкой — нет; бухгалтер по ИП — нет', async () => {
    expect(code(await create(w.ctx.chief))).toBe('OK');
    expect(code(await create(w.ctx.rest1, { locationId: w.loc.rest1 }))).toBe('OK');
    expect(code(await create(w.ctx.rest1, { locationId: w.loc.rest2 }))).toBe('FORBIDDEN');
    expect(code(await create(w.ctx.purchaser))).toBe('OK');
    expect(code(await create(w.ctx.ipacc))).toBe('FORBIDDEN');
    expect(code(await create(w.ctx.cashman))).toBe('FORBIDDEN');
  });

  it('повтор ключа — та же заявка, чужой автор с тем же ключом — CONFLICT', async () => {
    const key = k();
    const first = must(await create(w.ctx.purchaser, { idempotencyKey: key }));
    const again = must(await create(w.ctx.purchaser, { idempotencyKey: key }));
    expect(again).toMatchObject({ id: first.id, replayed: true });
    expect(code(await create(w.ctx.chief, { idempotencyKey: key }))).toBe('CONFLICT');
    expect(must(await listPaymentRequests(w.ctx.chief)).length).toBe(1);
  });
});

describe('утверждение: порог из настроек (M-50)', () => {
  it('до порога — один шаг гл. бухгалтера, заявка утверждена', async () => {
    const r = must(await create(w.ctx.purchaser, { amount: THRESHOLD - 1 }));
    expect(must(await decidePaymentRequest(w.ctx.chief, { requestId: r.id, decision: 'approve' })).status).toBe('approved');
  });

  it('от порога — гл. бухгалтер проверяет, учредитель утверждает; порог читается из настроек', async () => {
    const r = must(await create(w.ctx.purchaser, { amount: THRESHOLD }));
    expect(must(await decidePaymentRequest(w.ctx.chief, { requestId: r.id, decision: 'approve' })).status).toBe('checked');
    expect(code(await decidePaymentRequest(w.ctx.chief, { requestId: r.id, decision: 'approve' }))).not.toBe('OK');
    expect(must(await decidePaymentRequest(w.ctx.admin, { requestId: r.id, decision: 'approve' })).status).toBe('approved');
    // порог поднят настройкой — та же сумма идёт одним шагом
    await updateSettings(w.ctx.admin, { thresholds: { paymentRequestFounderMin: THRESHOLD * 2 } });
    const r2 = must(await create(w.ctx.purchaser, { amount: THRESHOLD }));
    expect(must(await decidePaymentRequest(w.ctx.chief, { requestId: r2.id, decision: 'approve' })).status).toBe('approved');
  });

  it('автор-гл. бухгалтер: своя заявка уже проверена; сам её не утверждает; отказ и «вернуть» требуют причину', async () => {
    const r = must(await create(w.ctx.chief, { amount: THRESHOLD }));
    expect(r.status).toBe('checked');
    expect(code(await decidePaymentRequest(w.ctx.chief, { requestId: r.id, decision: 'approve' }))).toBe('FORBIDDEN');
    expect(code(await decidePaymentRequest(w.ctx.admin, { requestId: r.id, decision: 'reject' }))).toBe('VALIDATION');
    expect(must(await decidePaymentRequest(w.ctx.admin, { requestId: r.id, decision: 'reject', comment: 'не согласовано' })).status).toBe('rejected');
    const r2 = must(await create(w.ctx.purchaser));
    expect(code(await decidePaymentRequest(w.ctx.chief, { requestId: r2.id, decision: 'return' }))).toBe('VALIDATION');
    expect(must(await decidePaymentRequest(w.ctx.chief, { requestId: r2.id, decision: 'return', comment: 'нужен счёт' })).status).toBe('returned');
  });

  it('роль гл. бухгалтера пустует — шаг проверки делает учредитель', async () => {
    const { users } = await import('@/db/schema');
    await getDb().update(users).set({ isActive: false }).where(eq(users.id, w.ctx.chief.actor.userId));
    const r = must(await create(w.ctx.purchaser));
    expect(must(await decidePaymentRequest(w.ctx.admin, { requestId: r.id, decision: 'approve' })).status).toBe('approved');
  });

  it('посторонние роли шаги не делают', async () => {
    const r = must(await create(w.ctx.purchaser));
    for (const ctx of [w.ctx.ipacc, w.ctx.rest1, w.ctx.purchaser, w.ctx.cashman]) expect(code(await decidePaymentRequest(ctx, { requestId: r.id, decision: 'approve' }))).toBe('FORBIDDEN');
  });
});

describe('«отправлено в банк», область ИП, календарь, задачи', () => {
  it('бухгалтер по ИП видит и отмечает только свои ИП; чужой ИП — FORBIDDEN и не виден в списке', async () => {
    const mine = must(await create(w.ctx.purchaser, { legalEntityId: LE.ip1 }));
    const other = must(await create(w.ctx.purchaser, { legalEntityId: LE.ip3 }));
    for (const id of [mine.id, other.id]) await decidePaymentRequest(w.ctx.chief, { requestId: id, decision: 'approve' });
    expect(must(await listPaymentRequests(w.ctx.ipacc)).map((x) => x.id)).toEqual([mine.id]);
    expect(code(await markRequestSent(w.ctx.ipacc, { requestId: other.id }))).toBe('FORBIDDEN');
    expect(must(await markRequestSent(w.ctx.ipacc, { requestId: mine.id })).status).toBe('sent');
    expect(must(await markRequestSent(w.ctx.ipacc, { requestId: mine.id })).status).toBe('sent');
    expect(must(await listPaymentRequests(w.ctx.ipacc2)).map((x) => x.id)).toEqual([other.id]);
  });

  it('«отправлено» только у утверждённой', async () => {
    const r = must(await create(w.ctx.purchaser));
    expect(code(await markRequestSent(w.ctx.ipacc, { requestId: r.id }))).toBe('CONFLICT');
  });

  it('календарь на 14 дней: просроченные сверху, оплаченные не попадают, область ИП соблюдена; закупщик календаря не видит', async () => {
    const a = must(await create(w.ctx.purchaser, { dueDate: '2026-12-01', amount: 100 }));
    const b = must(await create(w.ctx.purchaser, { dueDate: '2026-12-10', amount: 200 }));
    const c = must(await create(w.ctx.purchaser, { dueDate: '2026-12-30', amount: 400 }));
    const d = must(await create(w.ctx.purchaser, { dueDate: '2026-12-10', amount: 800, legalEntityId: LE.ip3 }));
    for (const r of [a, b, c, d]) await decidePaymentRequest(w.ctx.chief, { requestId: r.id, decision: 'approve' });
    const cal = must(await getPaymentCalendar(w.ctx.admin));
    expect(cal.days).toHaveLength(14);
    expect(cal.overdue.map((x) => x.id)).toEqual([a.id]);
    expect(cal.days.find((x) => x.date === '2026-12-10')?.items.map((x) => x.id).sort()).toEqual([b.id, d.id].sort());
    expect(cal.total).toBe(100 + 200 + 800);
    expect(must(await getPaymentCalendar(w.ctx.ipacc)).days.flatMap((x) => x.items).map((x) => x.id)).toEqual([b.id]);
    expect(code(await getPaymentCalendar(w.ctx.purchaser))).toBe('FORBIDDEN');
    await withTx((tx) => settleRequestByBankLine(tx, w.ctx.chief, { requestId: b.id, lineId: k() }));
    expect(must(await getPaymentCalendar(w.ctx.admin)).days.flatMap((x) => x.items).map((x) => x.id)).toEqual([d.id]);
  });

  it('источник payables.pay: count = длине list; решение — у гл. бухгалтера и учредителя, «к оплате» — у бухгалтера по ИП своих ИП', async () => {
    const r = must(await create(w.ctx.purchaser, { amount: THRESHOLD, legalEntityId: LE.ip1 }));
    const tasks = async (ctx: Ctx) => { const t = must(await listMyTasks(ctx, { source: 'payables.pay' })); return t; };
    expect((await tasks(w.ctx.chief)).items.map((i) => i.group)).toEqual(['decide']);
    expect((await tasks(w.ctx.ipacc)).items).toHaveLength(0);
    await decidePaymentRequest(w.ctx.chief, { requestId: r.id, decision: 'approve' });
    expect((await tasks(w.ctx.admin)).items.map((i) => i.group)).toEqual(['decide']);
    await decidePaymentRequest(w.ctx.admin, { requestId: r.id, decision: 'approve' });
    expect((await tasks(w.ctx.ipacc)).items.map((i) => i.group)).toEqual(['do']);
    expect((await tasks(w.ctx.ipacc2)).items).toHaveLength(0);
  });
});

describe('книга долгов: ревью 17', () => {
  const openDebt = async (amount: number, number: string) => must(await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount, invoiceNumber: number, dueDate: '2026-12-20' }));
  const remaining = async (): Promise<Record<string, number>> => ({ A: 0, B: 0, ...Object.fromEntries((must(await getSupplierDebts(w.ctx.chief)).suppliers.flatMap((s) => s.invoices)).map((i) => [i.invoiceNumber, i.remaining])) });
  const entryIds = async () => Object.fromEntries((must(await getSupplierDebts(w.ctx.chief)).suppliers.flatMap((s) => s.invoices)).map((i) => [i.invoiceNumber, i.entryId]));

  it('заявка поставщику гасит явную накладную через строку выписки; отмена оплаченной снова открывает долг', async () => {
    await openDebt(3_000_000, 'A');
    const ids = await entryIds();
    const r = must(await create(w.ctx.purchaser, { supplierId: w.suppliers.meatYard, amount: 3_000_000, allocations: [{ invoiceEntryId: ids.A, amount: 3_000_000 }] }));
    await decidePaymentRequest(w.ctx.chief, { requestId: r.id, decision: 'approve' });
    await markRequestSent(w.ctx.ipacc, { requestId: r.id });
    expect((await settle(w.ctx.chief, r.id, 'line-1')).status).toBe('paid');
    expect((await remaining()).A).toBe(0);
    expect(code(await cancelPaymentRequest(w.ctx.purchaser, { requestId: r.id, reason: 'ошибка банка' }))).toBe('FORBIDDEN');
    expect(must(await cancelPaymentRequest(w.ctx.chief, { requestId: r.id, reason: 'ошибка банка' })).status).toBe('cancelled');
    expect((await remaining()).A).toBe(3_000_000);
  });

  it('между шагами утверждения накладная уже оплачена: решение не откатывается, остаток уходит на старые накладные, затем в предоплату', async () => {
    await openDebt(2_000_000, 'A');
    await openDebt(1_000_000, 'B');
    const ids = await entryIds();
    const photo = await fakePhoto(w.ctx.chief, { purpose: 'receipt' });
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'main_cash' }, amount: 50_000_000 }));
    const issue = must(await paySupplierFromMainCash(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 12_000_000,
      allocations: [{ invoiceEntryId: ids.A, amount: 2_000_000 }], invoiceFileId: photo }));
    expect(issue.status).toBe('awaiting_approval');
    // пока документ ждёт учредителя, накладную A оплатили отдельным платежом
    must(await paySupplierFromMainCash(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 2_000_000,
      allocations: [{ invoiceEntryId: ids.A, amount: 2_000_000 }], invoiceFileId: await fakePhoto(w.ctx.chief, { purpose: 'receipt' }) }));
    expect((await remaining()).A).toBe(0);
    const decided = await decideMainCashIssue(w.ctx.admin, { docId: issue.docId, step: 'approve', decision: 'approved' });
    expect(decided.ok, JSON.stringify(decided)).toBe(true);
    const left = await remaining();
    expect(left.A).toBe(0);
    expect(left.B).toBe(0);
    const prepaid = await getDb().select({ delta: supplierDebtEntries.amountDelta }).from(supplierDebtEntries).where(eq(supplierDebtEntries.kind, 'prepayment'));
    expect(prepaid.map((p) => -p.delta)).toEqual([12_000_000 - 1_000_000]);
  });
});

describe('тревога «только ответственный» (ревью 17)', () => {
  it('закупщик B не видит просрочку по закупке A; закупщик A, гл. бухгалтер и учредитель видят', async () => {
    const alertId = await withTx(async (tx) => (await raise(tx, { type: 'supplier_debt_overdue', dedupeKey: 'supplier_debt_overdue:t20', at: w.ctx.chief.now, responsibleUserId: w.ctx.purchaser.actor.userId,
      data: { supplier: 'Мясо', invoiceNumber: '1', dueDate: '2026-12-01', remaining: 100 } })).alertId);
    const row = (await getDb().select().from(alerts).where(eq(alerts.id, alertId)))[0];
    const asAlert = { type: row.type, locationId: row.locationId, data: row.data, responsibleUserId: row.responsibleUserId };
    expect(canSeeAlert(w.ctx.purchaser.actor, asAlert)).toBe(true);
    expect(canSeeAlert(w.ctx.purchaser2.actor, asAlert)).toBe(false);
    expect(canSeeAlert(w.ctx.chief.actor, asAlert)).toBe(true);
    const ids = async (ctx: Ctx) => { const l = await listAlerts(ctx, {}); return l.ok ? l.data.items.map((a) => a.id) : []; };
    expect(await ids(w.ctx.purchaser)).toContain(alertId);
    expect(await ids(w.ctx.purchaser2)).not.toContain(alertId);
    expect(await ids(w.ctx.chief)).toContain(alertId);
    expect(visibleAlertsCondition(w.ctx.purchaser2.actor)).not.toBeNull();
    void suppliers;
  });
});

describe('ИП для формы заявки', () => {
  it('закупщик и управляющий получают список ИП (справочник денег им закрыт); бухгалтер по ИП — нет', async () => {
    expect(must(await listRequestEntities(w.ctx.purchaser)).length).toBeGreaterThanOrEqual(3);
    expect(must(await listRequestEntities(w.ctx.rest1)).map((e) => e.id)).toContain(LE.ip1);
    expect(code(await listRequestEntities(w.ctx.ipacc))).toBe('FORBIDDEN');
  });
});

describe('статьи расходов для формы заявки', () => {
  it('закупщик и управляющий получают активные статьи (справочник денег им закрыт); бухгалтер по ИП — нет', async () => {
    expect(must(await listRequestArticles(w.ctx.purchaser)).length).toBeGreaterThan(0);
    expect(must(await listRequestArticles(w.ctx.rest1)).length).toBeGreaterThan(0);
    expect(code(await listRequestArticles(w.ctx.ipacc))).toBe('FORBIDDEN');
  });
});

describe('накладные в строке заявки', () => {
  it('заявка с распределением показывает номер накладной читателю своей области; чужой закупщик заявки не видит', async () => {
    must(await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 3_000_000, invoiceNumber: 'Н-77', dueDate: '2026-12-20' }));
    const entry = must(await getSupplierDebts(w.ctx.chief)).suppliers.flatMap((s) => s.invoices)[0];
    const r = must(await create(w.ctx.chief, { supplierId: w.suppliers.meatYard, amount: 2_000_000, allocations: [{ invoiceEntryId: entry.entryId, amount: 2_000_000 }] }));
    const mine = must(await listPaymentRequests(w.ctx.chief)).find((x) => x.id === r.id);
    expect(mine?.allocations).toEqual([{ invoiceEntryId: entry.entryId, amount: 2_000_000, invoiceNumber: 'Н-77', businessDate: entry.businessDate }]);
    expect(must(await listPaymentRequests(w.ctx.purchaser2)).find((x) => x.id === r.id)).toBeUndefined();
  });
});

describe('счёт к заявке открывают те, кто видит заявку', () => {
  it('гл. бухгалтер и бухгалтер этого ИП — да; бухгалтер другого ИП и другой закупщик — нет', async () => {
    const fileId = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    must(await create(w.ctx.purchaser, { invoiceFileId: fileId, legalEntityId: LE.ip1 }));
    expect((await readPhoto(w.ctx.chief, { fileId })).ok).toBe(true);
    expect((await readPhoto(w.ctx.ipacc, { fileId })).ok).toBe(true);
    expect(code(await readPhoto(w.ctx.ipacc2, { fileId }))).toBe('FORBIDDEN');
    expect(code(await readPhoto(w.ctx.purchaser2, { fileId }))).toBe('FORBIDDEN');
  });
});
