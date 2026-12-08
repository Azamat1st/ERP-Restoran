// Аудит 2026-12 (money): воспроизведения MONEY-2, MONEY-7, MONEY-8, MONEY-10. Тесты утверждают ПРАВИЛЬНОЕ поведение и сейчас красные.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { closeBankWeek } from '@/domain/bank';
import { countShiftClose, openShift, submitShift, type ShiftLineInput } from '@/domain/cash';
import { postOpeningBalance, upsertExpenseArticle } from '@/domain/money';
import { withTx } from '@/domain/platform';
import { cancelPurchase, submitPurchase } from '@/domain/purchasing';
import { getFoundersDashboard, runReport } from '@/domain/reports';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE, REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { advanceSnapshotIn, applyBankPayment, checkAdvance, confirmAdvanceReceived, confirmAdvanceReturn, getMyAdvance, getSupplierDebts, issueAdvance, listAdvances, paySupplierFromMainCash, postOpeningSupplierDebt, returnAdvanceRemainder } from './index';

let w: World;
const key = () => randomUUID();
type Failed = { ok: boolean; data?: unknown; error?: { code: string; messageKey?: string } };
const outcome = (r: Failed) => (r.ok ? 'OK' : `${r.error?.code} ${r.error?.messageKey}`);
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};
const rows = async <T>(query: ReturnType<typeof sql>): Promise<T[]> => (await getDb().execute(query)).rows as T[];
/** Остаток места по журналу движений — независимо от команд чтения. */
const bookOf = async (kind: string): Promise<number> =>
  Number((await rows<{ bal: string }>(sql`select coalesce(sum(m.amount_delta), 0)::bigint as bal from money_places p left join money_movements m on m.place_id = p.id where p.kind = ${kind}`))[0].bal);
const payFromMainCash = async (amount: number, allocations?: { invoiceEntryId: string; amount: number }[]) =>
  must(await paySupplierFromMainCash(w.ctx.chief, { idempotencyKey: key(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount, allocations,
    invoiceFileId: await fakePhoto(w.ctx.chief, { purpose: 'receipt' }) }));

/** Смена ресторана с расходом «в долг» поставщику: долг заводится без ИП. Возвращает «сдать смену». */
async function shiftWithExpenseOnCredit(amount: number): Promise<() => Promise<void>> {
  const article = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Хозтовары' })) as { id: string };
  const receipt = await fakePhoto(w.ctx.rest1, { purpose: 'receipt' });
  const lines: ShiftLineInput[] = [{ kind: 'revenue_cash', amount: 100_000 },
    { kind: 'expense', articleId: article.id, payee: 'Мясной двор', amount, paidBy: 'debt', supplierId: w.suppliers.meatYard, photoFileId: receipt }];
  const opened = must(await openShift(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, kind: 'single', openedCount: 0 })) as { shiftId: string };
  must(await countShiftClose(w.ctx.rest1, { shiftId: opened.shiftId, closingCount: 100_000, lines, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
  return async () => { must(await submitShift(w.ctx.rest1, { shiftId: opened.shiftId, submitKey: key(), lines })); };
}

async function purchaseFromAdvance(total: number) {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  return must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false,
    receiptTotal: total, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'advance',
    lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: total, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: w.ctx.purchaser.now.toISOString() })) as { documentId: string };
}

async function receivedAdvance(amount: number): Promise<string> {
  const issued = must(await issueAdvance(w.ctx.chief, { idempotencyKey: key(), purchaserUserId: w.ctx.purchaser.actor.userId, amount, source: 'main_cash' })) as { advanceId: string };
  must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: issued.advanceId }));
  return issued.advanceId;
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-01T04:00:00Z'));
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'main_cash' }, amount: 50_000_000 }));
});

describe('MONEY-2: долг без ИП (расход «в долг» из смены, поставщик без ИП по умолчанию)', () => {
  it('общий платёж поставщику гасит этот долг, а не уходит целиком в предоплату', async () => {
    // Arrange: смена ресторана с расходом «в долг» 500 ₽ поставщику
    await (await shiftWithExpenseOnCredit(50_000))();
    expect(must(await getSupplierDebts(w.ctx.chief)).totals.debt).toBe(50_000);

    // Act: главный бухгалтер платит эти 500 ₽ из главной кассы обычной формой (ИП обязателен, накладные не отмечает)
    const paid = await payFromMainCash(50_000) as { allocated: number; prepayment: number };

    // Assert
    const view = must(await getSupplierDebts(w.ctx.chief));
    expect({ allocated: paid.allocated, prepayment: paid.prepayment, debtLeft: view.totals.debt }).toEqual({ allocated: 50_000, prepayment: 0, debtLeft: 0 });
  });
});

describe('MONEY-2 (обратный порядок): предоплата уже есть, потом приходит долг без ИП', () => {
  it('новая накладная без ИП берёт свободную предоплату поставщика', async () => {
    // Arrange: поставщику заплатили 400 ₽ вперёд (накладных нет — вся сумма стала предоплатой)
    await payFromMainCash(40_000);
    const submit = await shiftWithExpenseOnCredit(50_000);

    // Act: смена сдаёт расход «в долг» 500 ₽ тому же поставщику
    await submit();

    // Assert: 400 ₽ предоплаты зачтены, остаток долга 100 ₽
    const [supplier] = must(await getSupplierDebts(w.ctx.chief)).suppliers;
    expect({ debt: supplier?.debt, credit: supplier?.credit }).toEqual({ debt: 10_000, credit: 0 });
  });
});

describe('MONEY-2 (явный план): платёж больше отмеченных накладных, рядом открыт долг без ИП', () => {
  it('остаток сверх плана гасит долг без ИП, а не уходит в предоплату', async () => {
    // Arrange: долг ИП-1 1 000 ₽ (ввод остатков) и долг без ИП 500 ₽ (расход смены «в долг»)
    must(await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: key(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 100_000, dueDate: '2026-12-05' }));
    const [opening] = must(await getSupplierDebts(w.ctx.chief)).suppliers[0].invoices;
    await (await shiftWithExpenseOnCredit(50_000))();

    // Act: оплата 1 300 ₽, отмечена только накладная ИП-1 на 1 000 ₽
    const paid = await payFromMainCash(130_000, [{ invoiceEntryId: opening.entryId, amount: 100_000 }]) as { allocated: number; prepayment: number };

    // Assert: 300 ₽ сверх плана ушли в долг без ИП
    const [supplier] = must(await getSupplierDebts(w.ctx.chief)).suppliers;
    expect({ allocated: paid.allocated, prepayment: paid.prepayment, debt: supplier?.debt, credit: supplier?.credit }).toEqual({ allocated: 130_000, prepayment: 0, debt: 20_000, credit: 0 });
  });
});

describe('MONEY-10: предоплата поставщику без открытых накладных', () => {
  /** Путь, достижимый с экрана (вторая проверка): долг 1 000 ₽, формой «Оплатить» заплатили 1 300 ₽ одной суммой. */
  const overpay = async () => {
    must(await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: key(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 100_000, dueDate: '2026-12-05' }));
    return await payFromMainCash(130_000) as { allocated: number; prepayment: number };
  };

  it('переплата формой «Оплатить»: накладная погашена, поставщик с предоплатой остаётся на экране долгов', async () => {
    const paid = await overpay();

    const view = must(await getSupplierDebts(w.ctx.chief));

    expect({ allocated: paid.allocated, prepayment: paid.prepayment, shown: view.suppliers.map((s) => ({ debt: s.debt, credit: s.credit })), totals: view.totals })
      .toEqual({ allocated: 100_000, prepayment: 30_000, shown: [{ debt: 0, credit: 30_000 }], totals: { debt: 0, overdue: 0, dueThisWeek: 0, credit: 30_000 } });
  });

  it('предоплата по строке выписки поставщику, у которого не было ни одной накладной, тоже видна', async () => {
    const paid = await withTx(async (tx) => ({ ok: true as const,
      data: await applyBankPayment(tx, w.ctx.chief, { lineId: randomUUID(), supplierId: w.suppliers.dairy, legalEntityId: LE.ip1, amount: 40_000 }) }));

    const view = must(await getSupplierDebts(w.ctx.chief));

    expect({ prepayment: must(paid).prepayment, shown: view.suppliers.map((s) => ({ supplierId: s.supplierId, debt: s.debt, credit: s.credit })) })
      .toEqual({ prepayment: 40_000, shown: [{ supplierId: w.suppliers.dairy, debt: 0, credit: 40_000 }] });
    expect(must(await getSupplierDebts(w.ctx.chief, { supplierId: w.suppliers.meatYard })).suppliers).toEqual([]);
  });

  it('отчёт «Долги поставщикам» показывает предоплату строкой поставщика, плитка учредителя — тем же числом, что итог отчёта', async () => {
    await overpay();

    const report = must(await runReport(w.ctx.admin, { reportId: 'supplier_debts', filters: {} }));
    const { tiles } = must(await getFoundersDashboard(w.ctx.admin));

    expect({ rows: report.rows.map((r) => ({ supplier: r.supplier, remaining: r.remaining, credit: r.credit })), totals: report.totals, tile: tiles.debts })
      .toEqual({ rows: [{ supplier: 'Мясной двор', remaining: null, credit: 30_000 }], totals: { amount: 0, paid: 0, remaining: 0, credit: 30_000 },
        tile: { supplier: 0, overdue: 0, red: false, prepaid: 30_000 } });
    expect(must(await runReport(w.ctx.admin, { reportId: 'supplier_debts', filters: { overdue: true } })).rows).toEqual([]);
  });

  it('закупщику и управляющему чужая предоплата не показывается', async () => {
    await overpay();

    for (const ctx of [w.ctx.purchaser, w.ctx.rest1]) {
      expect(must(await getSupplierDebts(ctx)), ctx.actor.fullName).toEqual({ suppliers: [], totals: { debt: 0, overdue: 0, dueThisWeek: 0, credit: 0 } });
      expect(must(await runReport(ctx, { reportId: 'supplier_debts', filters: {} })).rows, ctx.actor.fullName).toEqual([]);
    }
  });
});

describe('MONEY-7: закупка из подотчёта после закрытия недели банка', () => {
  it('учредитель может отменить ошибочную закупку прошлой недели', async () => {
    await receivedAdvance(5_000_000);
    const purchase = await purchaseFromAdvance(120_000);
    w.setNow(new Date('2026-12-08T04:00:00Z'));
    must(await closeBankWeek(w.ctx.ipacc, { weekStart: '2026-11-30' }));
    must(await closeBankWeek(w.ctx.ipacc2, { weekStart: '2026-11-30' }));
    must(await closeBankWeek(w.ctx.chief, { weekStart: '2026-11-30' }));

    const cancelled = await cancelPurchase(w.ctx.admin, { documentId: purchase.documentId, reason: 'закупка внесена дважды' });

    expect(outcome(cancelled)).toBe('OK');
  });
});

describe('MONEY-8: закупку отменили после того, как выдачу подотчёта закрыли', () => {
  /** Выдано 5 000 ₽, куплено на 1 200 ₽, возвращено 3 800 ₽, выдача проверена и закрыта; потом закупщик отменяет закупку (её ещё не приняли). */
  async function closedAdvanceWithCancelledPurchase(): Promise<string> {
    const advanceId = await receivedAdvance(500_000);
    const purchase = await purchaseFromAdvance(120_000);
    must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key(), advanceId, amount: 380_000 }));
    must(await confirmAdvanceReturn(w.ctx.chief, { advanceId }));
    must(await checkAdvance(w.ctx.chief, { advanceId }));
    expect(await bookOf('advance')).toBe(0);
    must(await cancelPurchase(w.ctx.purchaser, { documentId: purchase.documentId, reason: 'не купил' }));
    return advanceId;
  }
  const chiefList = async () => must(await listAdvances(w.ctx.chief)).map((r) => ({ advanceId: r.advanceId, status: r.status, returnPending: r.returnPending }));

  it('деньги на подотчёте закупщика видны ему в «Моём подотчёте» и в остатке для закупки без сети', async () => {
    const advanceId = await closedAdvanceWithCancelledPurchase();

    const mine = must(await getMyAdvance(w.ctx.purchaser));
    const offline = await withTx(async (tx) => ({ ok: true as const, data: await advanceSnapshotIn(tx, w.ctx.purchaser) }));

    expect({ book: await bookOf('advance'), card: mine && { advanceId: mine.advanceId, status: mine.status, balance: mine.balance, returnPending: mine.returnPending, dueAt: mine.dueAt },
      offline: must(offline)?.balance })
      .toEqual({ book: 120_000, card: { advanceId, status: 'closed', balance: 120_000, returnPending: false, dueAt: null }, offline: 120_000 });
  });

  it('закупщик возвращает этот остаток по закрытой выдаче, гл. бухгалтер принимает — книга в нуле, выдача остаётся закрытой', async () => {
    const advanceId = await closedAdvanceWithCancelledPurchase();
    const mainBefore = await bookOf('main_cash');

    // Act
    const foreign = await returnAdvanceRemainder(w.ctx.purchaser2, { idempotencyKey: key(), advanceId, amount: 120_000 });
    const tooMuch = await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key(), advanceId, amount: 120_001 });
    const reportOnly = await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key(), advanceId, amount: 0 });
    must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key(), advanceId, amount: 120_000 }));
    const waiting = { card: must(await getMyAdvance(w.ctx.purchaser))?.returnPending, chief: await chiefList() };
    must(await confirmAdvanceReturn(w.ctx.chief, { advanceId }));

    // Assert
    const [row] = await rows<{ status: string }>(sql`select status from advances where id = ${advanceId}::uuid`);
    expect({ foreign: outcome(foreign), tooMuch: outcome(tooMuch), reportOnly: outcome(reportOnly), waiting, book: await bookOf('advance'), mainGot: (await bookOf('main_cash')) - mainBefore,
      status: row.status, card: must(await getMyAdvance(w.ctx.purchaser)), chief: await chiefList() })
      .toEqual({ foreign: 'FORBIDDEN errors.forbidden', tooMuch: 'VALIDATION advances.err.returnTooMuch', reportOnly: 'CONFLICT advances.err.notReceived',
        waiting: { card: true, chief: [{ advanceId, status: 'closed', returnPending: true }] }, book: 0, mainGot: 120_000, status: 'closed', card: null, chief: [] });
  });

  it('закрытая выдача без денег на руках не открывается: карточки нет, возврат по ней — отказ', async () => {
    const advanceId = await receivedAdvance(500_000);
    must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key(), advanceId, amount: 500_000 }));
    must(await confirmAdvanceReturn(w.ctx.chief, { advanceId }));
    must(await checkAdvance(w.ctx.chief, { advanceId }));

    const again = await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key(), advanceId, amount: 1_000 });

    expect({ card: must(await getMyAdvance(w.ctx.purchaser)), again: outcome(again), chief: await chiefList() }).toEqual({ card: null, again: 'CONFLICT advances.err.notReceived', chief: [] });
  });

  it('после новой выдачи остаток числится за ней: по старой закрытой выдаче возврат — отказ', async () => {
    const closedId = await closedAdvanceWithCancelledPurchase();
    const openId = await receivedAdvance(100_000);

    const viaClosed = await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key(), advanceId: closedId, amount: 120_000 });
    const mine = must(await getMyAdvance(w.ctx.purchaser));

    expect({ viaClosed: outcome(viaClosed), card: mine && { advanceId: mine.advanceId, status: mine.status, balance: mine.balance } })
      .toEqual({ viaClosed: 'CONFLICT advances.err.notReceived', card: { advanceId: openId, status: 'received', balance: 220_000 } });
  });
});
