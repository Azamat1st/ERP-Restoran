import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { debtAllocations, discrepancies, interEntityDebts, supplierDebtEntries, suppliers } from '@/db/schema';
import { postOpeningBalance } from '@/domain/money';
import { onDiscrepancyAction } from '@/domain/receiving/resolve';
import { correctPurchase, submitPurchase } from '@/domain/purchasing';
import { correctPurchaseAfterReceipt } from '@/domain/purchasing/purchases';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { checkSupplierDebts } from './register';
import { applyBankPayment, getSupplierDebts, paySupplierFromAdvance, paySupplierFromMainCash, postOpeningSupplierDebt, recordExpenseOnCredit, recordSupplierReturn, reversePurchaseDebt } from '../index';
import { withTx } from '@/domain/platform';
import { decideMainCashIssue } from '@/domain/cash/transfers';
import { updateSettings } from '@/domain/catalog';
import { mainPlace, placeBalance } from '@/domain/cash/transfers/shared';
import { advanceBalanceOf } from '../advances/balance';
import { alerts, employees, employeeDebtEntries } from '@/db/schema';
import { canSeeAlert } from '@/domain/alerts/audience';
import { confirmReceipt, correctReceipt, getBlindSheet, submitInvoice } from '@/domain/receiving';
import { getDocument } from '@/domain/ledger';
import { freeCredits } from './ledger';

let w: World;
const k = () => crypto.randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'main_cash' }, amount: 50_000_000 }));
  await getDb().update(suppliers).set({ paymentDelayDays: 7 }).where(eq(suppliers.id, w.suppliers.meatYard));
});

async function debtPurchase(total: number, who: World['ctx']['purchaser'] = w.ctx.purchaser) {
  const photo = await fakePhoto(who, { purpose: 'receipt' });
  const r = await submitPurchase(who, { idempotencyKey: k(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1, invoiceNumber: null,
    noReceipt: false, receiptTotal: total, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'debt', legalEntityId: LE.ip1,
    lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: total, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: who.now.toISOString() });
  return must(r) as { documentId: string };
}
type PayInput = Omit<Parameters<typeof paySupplierFromMainCash>[1], 'invoiceFileId'> & { invoiceFileId?: string | null };
/** Оплата из главной кассы с фото подписанной накладной (без него — VALIDATION). */
const pay = async (ctx: World['ctx']['chief'], input: PayInput) => paySupplierFromMainCash(ctx, { invoiceFileId: await fakePhoto(ctx, { purpose: 'receipt' }), ...input });
const mainCash = () => withTx(async (tx) => placeBalance(tx, await mainPlace(tx, w.ctx.chief.now)));
const debts = async (ctx: World['ctx']['chief']) => must(await getSupplierDebts(ctx));
const rowsOf = async (ctx: World['ctx']['chief']) => (await debts(ctx)).suppliers.flatMap((s) => s.invoices);

describe('долг по накладной считается из записей', () => {
  it('закупка «Долг» даёт накладную с суммой и сроком по отсрочке поставщика', async () => {
    await debtPurchase(100_000);
    const [row] = await rowsOf(w.ctx.chief);
    expect(row).toMatchObject({ amount: 100_000, paid: 0, remaining: 100_000, overdue: false });
    expect(row.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await debts(w.ctx.chief)).totals).toMatchObject({ debt: 100_000 });
  });

  it('общий платёж гасит старые накладные первыми, частично; остаток долга виден', async () => {
    await debtPurchase(100_000);
    await debtPurchase(50_000);
    const paid = must(await pay(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 120_000 }));
    expect(paid).toMatchObject({ allocated: 120_000, prepayment: 0 });
    const rows = await rowsOf(w.ctx.chief);
    expect(rows.map((r) => [r.amount, r.remaining])).toEqual([[50_000, 30_000]]); // старая накладная закрыта целиком, остаток — на новой
    expect((await debts(w.ctx.chief)).totals.debt).toBe(30_000);
  });

  it('явное распределение по накладным: платёж идёт на выбранную, а не на старую', async () => {
    await debtPurchase(100_000);
    await debtPurchase(50_000);
    const [oldest, newest] = await rowsOf(w.ctx.chief);
    must(await pay(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 50_000,
      allocations: [{ invoiceEntryId: newest.entryId, amount: 50_000 }] }));
    const after = await rowsOf(w.ctx.chief);
    expect(after).toHaveLength(1);
    expect(after[0].entryId).toBe(oldest.entryId);
  });

  it('повтор платежа с тем же ключом ничего не пишет второй раз', async () => {
    await debtPurchase(100_000);
    const key = k();
    const input = { idempotencyKey: key, supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 40_000 };
    must(await pay(w.ctx.chief, input));
    const again = must(await pay(w.ctx.chief, input));
    expect(again.replayed).toBe(true);
    expect((await debts(w.ctx.chief)).totals.debt).toBe(60_000);
  });

  it('платёж больше долга: излишек — предоплата, и следующая закупка «Долг» её гасит', async () => {
    await debtPurchase(10_000);
    const paid = must(await pay(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 25_000 }));
    expect(paid).toMatchObject({ allocated: 10_000, prepayment: 15_000 });
    await debtPurchase(40_000);
    expect((await debts(w.ctx.chief)).totals.debt).toBe(25_000);
  });

  it('платёж ИП за накладную другого ИП пишет внутренний долг между ИП', async () => {
    await debtPurchase(30_000);
    must(await pay(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip2, amount: 30_000,
      allocations: [{ invoiceEntryId: (await rowsOf(w.ctx.chief))[0].entryId, amount: 30_000 }] }));
    const rows = await getDb().select().from(interEntityDebts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ payerLegalEntityId: LE.ip2, debtorLegalEntityId: LE.ip1, amountDelta: 30_000 });
  });

  it('правка закупки: прошлая версия долга откатывается, платёж по ней возвращается кредитом', async () => {
    const p = await debtPurchase(100_000);
    must(await pay(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 100_000 }));
    await withTx(async (tx) => { await reversePurchaseDebt(tx, w.ctx.purchaser, { documentId: p.documentId, revision: 1 }); return { ok: true as const, data: null }; });
    expect((await debts(w.ctx.chief)).totals.debt).toBe(0);
    const credit = await getDb().execute(sql`select -sum(e.amount_delta) - coalesce(sum(a.s), 0) as free from supplier_debt_entries e left join (select payment_entry_id, sum(amount) s from debt_allocations group by 1) a on a.payment_entry_id = e.id where e.kind = 'payment'`);
    expect(Number((credit as unknown as { rows: { free: string }[] }).rows[0].free)).toBe(100_000);
  });
});

describe('расход «в долг», претензия, возврат', () => {
  it('расход «в долг» из смены создаёт долг по поставщику и точке; повтор строки не задваивает', async () => {
    const line = crypto.randomUUID();
    const post = () => withTx(async (tx) => { await recordExpenseOnCredit(tx, w.ctx.rest1, { shiftLineId: line, supplierId: w.suppliers.meatYard, amount: 70_000, articleId: null, locationId: w.loc.rest1, legalEntityId: LE.ip1 }); return { ok: true as const, data: null }; });
    await post();
    await post();
    const [row] = await rowsOf(w.ctx.chief);
    expect(row).toMatchObject({ kind: 'expense_on_credit', remaining: 70_000, locationId: w.loc.rest1 });
    expect(await getDb().select().from(supplierDebtEntries)).toHaveLength(1);
  });

  it('«Претензия поставщику» в тревоге приёмки уменьшает долг по накладной этой закупки', async () => {
    const p = await debtPurchase(100_000);
    const [d] = await getDb().insert(discrepancies).values({ source: 'receipt', incomingDocumentId: p.documentId, locationId: w.loc.rest1, status: 'open', shortageValue: 30_000, isBlind: false, createdAt: w.ctx.chief.now }).returning({ id: discrepancies.id });
    await withTx(async (tx) => { await onDiscrepancyAction(tx, w.ctx.chief, { document: { id: p.documentId } } as never, 'supplier_claim', { comment: null, employeeUserId: null }); return { ok: true as const, data: null }; });
    const [row] = await rowsOf(w.ctx.chief);
    expect(row.remaining).toBe(70_000);
    expect((await getDb().select().from(discrepancies).where(eq(discrepancies.id, d.id)))[0].resolution).toBe('supplier_claim');
  });

  it('«Вина закупщика» без карточки зарплаты — VALIDATION «заведите карточку», расхождение остаётся открытым', async () => {
    const p = await debtPurchase(100_000);
    const [d] = await getDb().insert(discrepancies).values({ source: 'receipt', incomingDocumentId: p.documentId, locationId: w.loc.rest1, status: 'open', shortageValue: 30_000, isBlind: false, createdAt: w.ctx.chief.now }).returning({ id: discrepancies.id });
    const run = withTx(async (tx) => { await onDiscrepancyAction(tx, w.ctx.chief, { document: { id: p.documentId } } as never, 'purchaser_fault', { comment: null, employeeUserId: w.ctx.purchaser.actor.userId }); return { ok: true as const, data: null }; });
    await expect(run).rejects.toMatchObject({ error: { code: 'VALIDATION', messageKey: 'debts.err.createEmployeeCard' } });
    expect((await getDb().select().from(discrepancies).where(eq(discrepancies.id, d.id)))[0].status).toBe('open');
  });

  it('возврат поставщику уменьшает долг на стоимость возвращённого', async () => {
    await debtPurchase(100_000);
    const docId = (await getDb().execute(sql`select id from documents where type = 'purchase' limit 1`) as unknown as { rows: { id: string }[] }).rows[0].id;
    await getDb().execute(sql`update documents set supplier_id = ${w.suppliers.meatYard}::uuid where id = ${docId}::uuid`).catch(() => undefined);
    await withTx(async (tx) => { await recordSupplierReturn(tx, w.ctx.rest1, { documentId: docId, amount: 20_000 }); return { ok: true as const, data: null }; });
    expect((await debts(w.ctx.chief)).totals.debt).toBe(80_000);
  });
});

describe('начальные остатки, тревоги, области', () => {
  it('начальный остаток долга: повтор ключа не задваивает, чужой автор с ключом — CONFLICT, виден в долгах', async () => {
    const key = k();
    const input = { idempotencyKey: key, supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 500_000, invoiceNumber: 'Н-17', dueDate: '2026-12-01' };
    must(await postOpeningSupplierDebt(w.ctx.chief, input));
    expect(must(await postOpeningSupplierDebt(w.ctx.chief, input)).replayed).toBe(true);
    expect((await postOpeningSupplierDebt(w.ctx.admin, input)).ok).toBe(false);
    const [row] = await rowsOf(w.ctx.chief);
    expect(row).toMatchObject({ kind: 'opening', remaining: 500_000, invoiceNumber: 'Н-17', overdue: true });
  });

  it('просрочка даёт тревогу supplier_debt_overdue, оплата её закрывает; предоплата без поставки за 3 дня — prepayment_open', async () => {
    await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 100_000, dueDate: '2000-01-01' });
    const now = w.ctx.chief.now;
    expect((await checkSupplierDebts(now)).overdue).toBe(1);
    const open = async (type: string) => Number(((await getDb().execute(sql`select count(*) c from alerts where type = ${type} and status = 'open'`)) as unknown as { rows: { c: string }[] }).rows[0].c);
    expect(await open('supplier_debt_overdue')).toBe(1);
    must(await pay(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 130_000 }));
    await checkSupplierDebts(now);
    expect(await open('supplier_debt_overdue')).toBe(0);
    expect(await open('prepayment_open')).toBe(0);
    const later = new Date(now.getTime() + 4 * 86_400_000);
    expect((await checkSupplierDebts(later)).prepayments).toBe(1);
    expect(await open('prepayment_open')).toBe(1);
  });

  it('закупщик видит только свои долги, чужой закупщик — ничего; кассир цеха — FORBIDDEN; плательщик — только гл. бухгалтер', async () => {
    await debtPurchase(100_000);
    expect(await rowsOf(w.ctx.purchaser)).toHaveLength(1);
    expect(await rowsOf(w.ctx.purchaser2)).toHaveLength(0);
    expect((await getSupplierDebts(w.ctx.cex)).ok).toBe(false);
    expect((await pay(w.ctx.purchaser, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 1_000 })).ok).toBe(false);
  });

  it('оплата по строке выписки (внутренняя) распределяется так же и повторяется безопасно', async () => {
    await debtPurchase(60_000);
    const line = crypto.randomUUID();
    const pay = () => withTx(async (tx) => ({ ok: true as const, data: await applyBankPayment(tx, w.ctx.chief, { lineId: line, supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 60_000 }) }));
    must(await pay());
    must(await pay());
    expect((await debts(w.ctx.chief)).totals.debt).toBe(0);
    expect(await getDb().select().from(debtAllocations)).toHaveLength(1);
  });
});

describe('M-32: оплата из главной кассы идёт через утверждение выдачи', () => {
  const issueInput = (amount: number) => ({ idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount });

  it('выше порога: до утверждения учредителя нет ни движения денег, ни распределения; после — деньги ушли и долг погашен', async () => {
    await updateSettings(w.ctx.admin, { thresholds: { mainCashIssueApprovalMin: 50_000 } });
    await debtPurchase(100_000);
    const before = await mainCash();
    const paid = must(await pay(w.ctx.chief, issueInput(100_000)));
    expect(paid).toMatchObject({ status: 'awaiting_approval', allocated: 0 });
    expect(await mainCash()).toBe(before);
    expect((await rowsOf(w.ctx.chief))[0].remaining).toBe(100_000);
    expect(await getDb().select().from(debtAllocations)).toHaveLength(0);
    const done = must(await decideMainCashIssue(w.ctx.admin, { docId: paid.docId, step: 'approve', decision: 'approved' }));
    expect(done.status).toBe('done');
    expect(await mainCash()).toBe(before - 100_000);
    expect(await rowsOf(w.ctx.chief)).toHaveLength(0);
  });

  it('отказ учредителя: денег и погашения нет', async () => {
    await updateSettings(w.ctx.admin, { thresholds: { mainCashIssueApprovalMin: 50_000 } });
    await debtPurchase(100_000);
    const before = await mainCash();
    const paid = must(await pay(w.ctx.chief, issueInput(100_000)));
    must(await decideMainCashIssue(w.ctx.admin, { docId: paid.docId, step: 'approve', decision: 'rejected', comment: 'не согласовано' }));
    expect(await mainCash()).toBe(before);
    expect((await rowsOf(w.ctx.chief))[0].remaining).toBe(100_000);
  });

  it('ниже порога — один шаг гл. бухгалтера: сразу done, деньги и долг сразу', async () => {
    await debtPurchase(100_000);
    const before = await mainCash();
    expect(must(await pay(w.ctx.chief, issueInput(100_000)))).toMatchObject({ status: 'done', allocated: 100_000 });
    expect(await mainCash()).toBe(before - 100_000);
  });

  it('без фото подписанной накладной — VALIDATION, документ не создаётся', async () => {
    await debtPurchase(100_000);
    const r = await paySupplierFromMainCash(w.ctx.chief, { ...issueInput(100_000), invoiceFileId: null });
    expect(r).toMatchObject({ ok: false, error: { code: 'VALIDATION', messageKey: 'debts.err.invoicePhotoRequired' } });
    expect((await rowsOf(w.ctx.chief))[0].remaining).toBe(100_000);
  });
});

describe('M-46: оплата из подотчёта закупщика', () => {
  const advInput = (amount: number, extra: object = {}) => ({ idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount, ...extra });
  const advance = () => withTx(async (tx) => advanceBalanceOf(tx, w.ctx.purchaser.actor.userId));

  it('подотчёт уменьшился, долг погашен старыми накладными первыми; повтор ключа ничего не пишет', async () => {
    await debtPurchase(100_000);
    await debtPurchase(50_000);
    const input = advInput(120_000);
    const first = must(await paySupplierFromAdvance(w.ctx.chief, input));
    expect(first).toMatchObject({ allocated: 120_000, prepayment: 0, status: 'done' });
    expect(await advance()).toBe(-120_000);
    expect((await rowsOf(w.ctx.chief)).map((r) => r.remaining)).toEqual([30_000]);
    expect(must(await paySupplierFromAdvance(w.ctx.chief, input))).toMatchObject({ replayed: true, docId: first.docId });
    expect(await advance()).toBe(-120_000);
    expect((await debts(w.ctx.chief)).totals.debt).toBe(30_000);
  });

  it('явный список накладных: платёж идёт на выбранную', async () => {
    await debtPurchase(100_000);
    await debtPurchase(50_000);
    const [, newer] = await rowsOf(w.ctx.chief);
    must(await paySupplierFromAdvance(w.ctx.chief, advInput(50_000, { invoiceIds: [newer.entryId] })));
    expect((await rowsOf(w.ctx.chief)).map((r) => r.remaining)).toEqual([100_000]);
  });

  it('чужая роль — FORBIDDEN; не закупщик в подотчёте — VALIDATION', async () => {
    await debtPurchase(100_000);
    expect(await paySupplierFromAdvance(w.ctx.purchaser, advInput(1_000))).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await paySupplierFromAdvance(w.ctx.rest1, advInput(1_000))).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await paySupplierFromAdvance(w.ctx.chief, advInput(1_000, { purchaserUserId: w.ctx.cex.actor.userId }))).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await advance()).toBe(0);
  });
});

describe('тревога просрочки, вина закупщика, слепота точки', () => {
  it('просрочка по закупке закупщика A: ответственный — A, видна ему и гл. бухгалтеру', async () => {
    await debtPurchase(100_000);
    await checkSupplierDebts(new Date(w.ctx.chief.now.getTime() + 20 * 86_400_000));
    const [alert] = await getDb().select().from(alerts).where(eq(alerts.type, 'supplier_debt_overdue'));
    expect(canSeeAlert(w.ctx.purchaser.actor, alert)).toBe(true);
    expect(alert.responsibleUserId).toBe(w.ctx.purchaser.actor.userId);
    expect(canSeeAlert(w.ctx.chief.actor, alert)).toBe(true);
  });

  it('«Вина закупщика» с карточкой сотрудника записывает долг сотрудника', async () => {
    const p = await debtPurchase(100_000);
    await getDb().insert(employees).values({ fullName: 'Закупщик', position: 'Закупщик', employment: 'unofficial', status: 'active', userId: w.ctx.purchaser.actor.userId,
      createdByUserId: w.ctx.admin.actor.userId, createdAt: w.ctx.admin.now });
    await getDb().insert(discrepancies).values({ source: 'receipt', incomingDocumentId: p.documentId, locationId: w.loc.rest1, status: 'open', shortageValue: 30_000, isBlind: false, createdAt: w.ctx.chief.now });
    await withTx(async (tx) => { await onDiscrepancyAction(tx, w.ctx.chief, { document: { id: p.documentId } } as never, 'purchaser_fault', { comment: null, employeeUserId: w.ctx.purchaser.actor.userId }); return { ok: true as const, data: null }; });
    expect(await getDb().select().from(employeeDebtEntries)).toHaveLength(1);
  });

  it('управляющий точки не видит строку долга по поставке до приёмки и в окне пересчёта, а после приёмки — видит', async () => {
    const p = await debtPurchase(100_000);
    expect(await rowsOf(w.ctx.rest1)).toHaveLength(0);
    const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId: p.documentId }));
    const receive = (qty: number) => confirmReceipt(w.ctx.rest1, { idempotencyKey: crypto.randomUUID(), documentId: p.documentId,
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty })), photoIds: [], clientCreatedAt: w.ctx.rest1.now.toISOString() });
    must(await receive(1));
    expect(await rowsOf(w.ctx.rest1)).toHaveLength(1);
  });
});

describe('долг следует за исправлением приёмки (таск 34, ревью 17)', () => {
  /** Заказ поставщику «Долг» на 200 ₽, приёмка и накладная на ту же сумму, полная оплата из главной кассы. Возвращает приёмку. */
  async function paidInvoice(): Promise<{ receiptId: string; invoiceEntryId: string }> {
    const order = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: k(), kind: 'supplier_order', supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1,
      invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-05', deliveryNote: null, paymentMethod: 'debt', legalEntityId: LE.ip1,
      lines: [{ productId: w.products.rice, qty: 20, pricePerUnit: 1_000 }], photos: [], clientCreatedAt: w.ctx.purchaser.now.toISOString() })) as { documentId: string };
    const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId: order.documentId }));
    const received = must(await confirmReceipt(w.ctx.rest1, { idempotencyKey: k(), documentId: order.documentId, photoIds: [], clientCreatedAt: w.ctx.rest1.now.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 20 })) })) as { receiptId: string };
    must(await submitInvoice(w.ctx.rest1, { receiptId: received.receiptId, invoiceNumber: 'Н-1', photoIds: [await fakePhoto(w.ctx.rest1, { purpose: 'invoice' })], invoiceTotal: 20_000,
      lines: [{ productId: w.products.rice, incomingLineId: null, invoiceQty: 20, invoicePrice: 1_000 }] }));
    const [row] = await rowsOf(w.ctx.chief);
    must(await pay(w.ctx.chief, { idempotencyKey: k(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 20_000 }));
    return { receiptId: received.receiptId, invoiceEntryId: row.entryId };
  }
  const fix = async (receiptId: string, invoiceTotal: number) => {
    const revision = (must(await getDocument(w.ctx.admin, { id: receiptId })) as { revision: number }).revision;
    return correctReceipt(w.ctx.admin, { idempotencyKey: k(), receiptId, expectedRevision: revision, invoiceTotal, reason: 'накладная исправлена',
      lines: [{ lineId: null, productId: w.products.rice, qty: 20 }] });
  };
  const freeOf = async () => withTx(async (tx) => (await freeCredits(tx, w.suppliers.meatYard)).reduce((s, c) => s + c.free, 0));

  it('накладная уменьшилась ниже оплаченного: поправка на разницу, лишнее возвращается в свободный кредит поставщика, а не теряется', async () => {
    const { receiptId } = await paidInvoice();
    expect(await freeOf()).toBe(0);
    must(await fix(receiptId, 15_000));
    expect(await rowsOf(w.ctx.chief)).toHaveLength(0); // накладная закрыта оплаченной частью
    expect(await freeOf()).toBe(5_000);
    const corrections = await getDb().select().from(supplierDebtEntries).where(eq(supplierDebtEntries.kind, 'correction'));
    expect(corrections.map((c) => c.amountDelta).sort((a, b) => a - b)).toEqual([-5_000, 0]); // 0 — поправка номера при приёмке накладной
  });

  it('накладная выросла: поправка вверх, свободный кредит гасит прибавку, остаток долга — разница; повтор той же суммы ничего не меняет', async () => {
    const { receiptId } = await paidInvoice();
    must(await fix(receiptId, 15_000));
    must(await fix(receiptId, 27_000));
    const [row] = await rowsOf(w.ctx.chief);
    expect(row).toMatchObject({ amount: 27_000, paid: 20_000, remaining: 7_000 });
    expect(await freeOf()).toBe(0);
    must(await fix(receiptId, 27_000));
    expect((await rowsOf(w.ctx.chief))[0]).toMatchObject({ amount: 27_000, remaining: 7_000 });
  });
});

describe('накладная приёмки после перевода закупки на «Подотчёт» (ревью 14)', () => {
  it('бумажная сумма не воскрешает развёрнутый долг: открытых накладных в книге нет', async () => {
    const input = (method: 'debt' | 'advance') => ({ idempotencyKey: k(), kind: 'supplier_order' as const, supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1,
      invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-05', deliveryNote: null, paymentMethod: method, legalEntityId: LE.ip1,
      lines: [{ productId: w.products.rice, qty: 20, pricePerUnit: 1_000 }], photos: [], clientCreatedAt: w.ctx.purchaser.now.toISOString() });
    const order = must(await submitPurchase(w.ctx.purchaser, input('debt'))) as { documentId: string };
    expect((await rowsOf(w.ctx.chief)).map((r) => r.remaining)).toEqual([20_000]);
    must(await correctPurchase(w.ctx.purchaser, { documentId: order.documentId, purchase: input('advance'), reason: 'оплачено подотчётом' }));
    expect((await rowsOf(w.ctx.chief)).filter((r) => r.remaining > 0)).toEqual([]);
    const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId: order.documentId }));
    const received = must(await confirmReceipt(w.ctx.rest1, { idempotencyKey: k(), documentId: order.documentId, photoIds: [], clientCreatedAt: w.ctx.rest1.now.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 20 })) })) as { receiptId: string };
    must(await submitInvoice(w.ctx.rest1, { receiptId: received.receiptId, invoiceNumber: 'Н-1', photoIds: [await fakePhoto(w.ctx.rest1, { purpose: 'invoice' })], invoiceTotal: 21_000,
      lines: [{ productId: w.products.rice, incomingLineId: null, invoiceQty: 20, invoicePrice: 1_050 }] }));
    expect((await rowsOf(w.ctx.chief)).filter((r) => r.remaining > 0)).toEqual([]);
  });
});

describe('долг по бумажной накладной заказа (ревью 16)', () => {
  /** Заказ поставщику «Долг» на 20 кг риса (цена — `price` или без цены), принят целиком; накладная ещё не внесена. */
  async function receivedOrder(price: number | null): Promise<{ documentId: string; receiptId: string }> {
    const order = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: k(), kind: 'supplier_order', supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1,
      invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: '2026-12-05', deliveryNote: null, paymentMethod: 'debt', legalEntityId: LE.ip1,
      lines: [{ productId: w.products.rice, qty: 20, pricePerUnit: price }], photos: [], clientCreatedAt: w.ctx.purchaser.now.toISOString() })) as { documentId: string };
    const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId: order.documentId }));
    const received = must(await confirmReceipt(w.ctx.rest1, { idempotencyKey: k(), documentId: order.documentId, photoIds: [], clientCreatedAt: w.ctx.rest1.now.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 20 })) })) as { receiptId: string };
    return { documentId: order.documentId, receiptId: received.receiptId };
  }
  const invoice = async (receiptId: string, invoiceTotal: number | null) => submitInvoice(w.ctx.rest1, { receiptId, invoiceNumber: 'Н-7',
    photoIds: [await fakePhoto(w.ctx.rest1, { purpose: 'invoice' })], invoiceTotal, lines: [{ productId: w.products.rice, incomingLineId: null, invoiceQty: 20, invoicePrice: null }] });

  it('заказ «Долг» без цен: бумажная сумма заводит долг на эту сумму; без бумажной суммы долга нет', async () => {
    const withPaper = await receivedOrder(null);
    const withoutPaper = await receivedOrder(null);
    expect(await rowsOf(w.ctx.chief)).toEqual([]);
    must(await invoice(withoutPaper.receiptId, null));
    expect(await rowsOf(w.ctx.chief)).toEqual([]);
    must(await invoice(withPaper.receiptId, 18_500));
    const rows = await rowsOf(w.ctx.chief);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 18_500, paid: 0, remaining: 18_500, invoiceNumber: 'Н-7', legalEntityId: LE.ip1, locationId: w.loc.rest1 });
    expect(rows[0].dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  const correctAfterReceipt = async (documentId: string, pricePerUnit: number) => {
    const doc = must(await getDocument(w.ctx.admin, { id: documentId })) as { revision: number; lines: { id: string }[] };
    return must(await correctPurchaseAfterReceipt(w.ctx.admin, { idempotencyKey: k(), documentId, expectedRevision: doc.revision, reason: 'цена по договору',
      lines: [{ lineId: doc.lines[0].id, qty: 20, pricePerUnit, pieces: null }] }));
  };

  it('учредитель исправил заказ «Долг» после приёмки с накладной: долг остаётся бумажной суммой, номер и срок переходят', async () => {
    const { documentId, receiptId } = await receivedOrder(1_000);
    must(await invoice(receiptId, 21_000));
    const [before] = await rowsOf(w.ctx.chief);
    expect(before).toMatchObject({ amount: 21_000, remaining: 21_000 });
    await correctAfterReceipt(documentId, 1_100);
    const rows = await rowsOf(w.ctx.chief);
    expect(rows.map((r) => ({ amount: r.amount, remaining: r.remaining, invoiceNumber: r.invoiceNumber, dueDate: r.dueDate })))
      .toEqual([{ amount: 21_000, remaining: 21_000, invoiceNumber: 'Н-7', dueDate: before.dueDate }]);
    await correctAfterReceipt(documentId, 900);
    expect((await rowsOf(w.ctx.chief)).map((r) => r.amount)).toEqual([21_000]);
  });

  it('накладная без бумажной суммы: исправление после приёмки берёт сумму строк', async () => {
    const { documentId, receiptId } = await receivedOrder(1_000);
    must(await invoice(receiptId, null));
    await correctAfterReceipt(documentId, 1_100);
    expect((await rowsOf(w.ctx.chief)).map((r) => r.amount)).toEqual([22_000]);
  });
});

describe('исправление закупки: «Подотчёт» → «Долг» новой ревизией (таск 24)', () => {
  it('долг по накладной появляется, расход подотчёта разворачивается', async () => {
    const advance = () => withTx(async (tx) => advanceBalanceOf(tx, w.ctx.purchaser.actor.userId));
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const input = (method: 'advance' | 'debt') => ({ idempotencyKey: k(), kind: 'self' as const, supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1, invoiceNumber: null,
      noReceipt: false, receiptTotal: 100_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: method, legalEntityId: LE.ip1,
      lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: 100_000, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' as const }],
      clientCreatedAt: w.ctx.purchaser.now.toISOString() });
    const bought = must(await submitPurchase(w.ctx.purchaser, input('advance'))) as { documentId: string };
    expect(await advance()).toBe(-100_000);
    expect(await rowsOf(w.ctx.chief)).toEqual([]);
    must(await correctPurchase(w.ctx.purchaser, { documentId: bought.documentId, purchase: input('debt'), reason: 'взяли в долг у поставщика' }));
    expect((await rowsOf(w.ctx.chief)).map((r) => ({ amount: r.amount, remaining: r.remaining }))).toEqual([{ amount: 100_000, remaining: 100_000 }]);
    expect(await advance()).toBe(0);
  });
});
