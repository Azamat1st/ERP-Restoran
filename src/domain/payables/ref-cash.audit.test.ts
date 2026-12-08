// Аудит 2026-12 (вторая проверка, ref-cash): встречные тесты к MONEY-8 и MONEY-10 — что из заявленного «не видно нигде» на деле
// видно, и та же находка MONEY-10 путём, которым человек доходит через экран. См. scratchpad/audit/ref-cash.md.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { postOpeningBalance } from '@/domain/money';
import { cancelPurchase, submitPurchase } from '@/domain/purchasing';
import { runReport } from '@/domain/reports';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { checkAdvance, confirmAdvanceReceived, confirmAdvanceReturn, getMyAdvance, getSupplierDebts, issueAdvance, paySupplierFromMainCash, postOpeningSupplierDebt,
  returnAdvanceRemainder } from './index';

let w: World;
const key = () => randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};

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

describe('MONEY-8 (встречный): закупку отменили после закрытия выдачи — где эти 1 200 ₽ всё-таки видны', () => {
  it('карточка «Моего подотчёта» и строка отчёта «Подотчёт» у закупщика показывают остаток, а следующая выдача несёт его в остатке', async () => {
    // Arrange: тот же сценарий, что у первого проверяющего — выдано 5 000 ₽, куплено на 1 200 ₽, возвращено 3 800 ₽, выдача закрыта
    const advanceId = await receivedAdvance(500_000);
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const purchase = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: key(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.warehouse,
      invoiceNumber: null, noReceipt: false, receiptTotal: 120_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'advance',
      lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: 120_000, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
      clientCreatedAt: w.ctx.purchaser.now.toISOString() })) as { documentId: string };
    must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: key(), advanceId, amount: 380_000 }));
    must(await confirmAdvanceReturn(w.ctx.chief, { advanceId }));
    must(await checkAdvance(w.ctx.chief, { advanceId }));
    must(await cancelPurchase(w.ctx.purchaser, { documentId: purchase.documentId, reason: 'не купил' }));

    // Act: что видит закупщик на /p/advance — карточка (getMyAdvance) и таблица под ней (отчёт advances с областью автора)
    const mine = must(await getMyAdvance(w.ctx.purchaser));
    const card = mine && { status: mine.status, balance: mine.balance };
    const table = must(await runReport(w.ctx.purchaser, { reportId: 'advances', filters: {} })).rows
      .map((r) => ({ issued: r.issued, spent: r.spent, returned: r.returned, balance: r.balance, status: r.status }));

    // Assert: карточка есть (до починки M8 её не было — это и была находка), остаток закрытой выдачи назван и в таблице
    expect({ card, table }).toEqual({ card: { status: 'closed', balance: 120_000 }, table: [{ issued: 500_000, spent: 0, returned: 380_000, balance: 120_000, status: 'closed' }] });

    // следующая выдача: «В подотчёте» показывает и новые деньги, и застрявшие — их можно потратить или вернуть
    await receivedAdvance(100_000);
    expect(must(await getMyAdvance(w.ctx.purchaser))?.balance).toBe(220_000);
  });
});

describe('MONEY-10 (тем же путём, что экран): переплата поставщику формой «Оплатить»', () => {
  it('накладная погашена, остаток платежа стал предоплатой — поставщик с предоплатой остаётся на экране долгов', async () => {
    // Arrange: долг 1 000 ₽; форма оплаты на экране есть только у поставщика с открытым долгом
    must(await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: key(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 100_000, dueDate: '2026-12-05' }));
    expect(must(await getSupplierDebts(w.ctx.chief)).suppliers.map((s) => s.supplierId)).toEqual([w.suppliers.meatYard]);

    // Act: заплатили 1 300 ₽ одной суммой
    const paid = must(await paySupplierFromMainCash(w.ctx.chief, { idempotencyKey: key(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 130_000,
      invoiceFileId: await fakePhoto(w.ctx.chief, { purpose: 'receipt' }) })) as { allocated: number; prepayment: number };

    // Assert: 300 ₽ предоплаты числятся за поставщиком и на экране долгов
    const view = must(await getSupplierDebts(w.ctx.chief));
    expect({ allocated: paid.allocated, prepayment: paid.prepayment, shown: view.suppliers.map((s) => ({ debt: s.debt, credit: s.credit })) })
      .toEqual({ allocated: 100_000, prepayment: 30_000, shown: [{ debt: 0, credit: 30_000 }] });
  });
});
