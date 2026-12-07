import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { advances, moneyDocs } from '@/db/schema';
import { postOpeningBalance } from '@/domain/money';
import { countMyTasks, listMyTasks, runReport } from '@/domain/reports';
import { submitPurchase } from '@/domain/purchasing';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { listAlerts } from '@/domain/alerts';
import { checkAdvancesOverdue } from './register';
import { advanceBalanceOf, checkAdvance, confirmAdvanceReceived, confirmAdvanceReturn, decideAdvanceIssue, getMyAdvance, issueAdvance, returnAdvanceRemainder, setAdvanceLimit } from '../index';

let w: World;
const k = () => crypto.randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};
const balance = () => getDb().transaction((tx) => advanceBalanceOf(tx as never, w.ctx.purchaser.actor.userId));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'main_cash' }, amount: 50_000_000 }));
});

async function issued(amount = 5_000_000) {
  return must(await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, amount, source: 'main_cash' }));
}

describe('подотчёт закупщика', () => {
  it('выдача → «Получил» → закупки → возврат → проверка: остаток и закрытие', async () => {
    const adv = await issued();
    expect(adv.status).toBe('approved');
    expect(await balance()).toBe(0); // до «Получил» денег на руках нет
    must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }));
    expect(await balance()).toBe(5_000_000);
    const my = must(await getMyAdvance(w.ctx.purchaser));
    expect(my).toMatchObject({ status: 'received', issued: 5_000_000, balance: 5_000_000 });
    // закупка «подотчёт» на 1 200 ₽ уменьшает остаток на итог по чеку
    const p = await purchase(120_000);
    expect(p.ok).toBe(true);
    expect(await balance()).toBe(5_000_000 - 120_000);
    const back = must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: k(), advanceId: adv.advanceId, amount: 5_000_000 - 120_000 }));
    expect(back.docId).toBeTruthy();
    must(await confirmAdvanceReturn(w.ctx.chief, { advanceId: adv.advanceId }));
    expect(await balance()).toBe(0);
    expect(must(await checkAdvance(w.ctx.chief, { advanceId: adv.advanceId })).status).toBe('closed');
    const [row] = await getDb().select().from(advances).where(eq(advances.id, adv.advanceId));
    expect(row.status).toBe('closed');
  });

  it('прошлый подотчёт не закрыт — CONFLICT; выше лимита — VALIDATION', async () => {
    await issued();
    const again = await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 1_000, source: 'main_cash' });
    expect(again).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    must(await setAdvanceLimit(w.ctx.chief, { purchaserUserId: w.ctx.purchaser2.actor.userId, limit: 100_000 }));
    const over = await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser2.actor.userId, amount: 100_001, source: 'main_cash' });
    expect(over).toMatchObject({ ok: false, error: { code: 'VALIDATION', messageKey: 'advances.err.overLimit' } });
  });

  it('закупка сверх остатка проходит предупреждением: остаток уходит в минус, перерасход оформляется выдачей закупщику', async () => {
    const adv = await issued(100_000);
    must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }));
    expect((await purchase(150_000)).ok).toBe(true);
    expect(await balance()).toBe(-50_000);
    must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: k(), advanceId: adv.advanceId, amount: 0 }));
    const checked = must(await checkAdvance(w.ctx.chief, { advanceId: adv.advanceId }));
    expect(checked.owedDocId).toBeTruthy();
    expect(await balance()).toBe(0);
  });

  it('роли: чужой закупщик, кассир и менеджер — FORBIDDEN; повтор ключа выдачи — тот же результат', async () => {
    const adv = await issued();
    expect(await confirmAdvanceReceived(w.ctx.purchaser2, { advanceId: adv.advanceId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await issueAdvance(w.ctx.purchaser, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 1_000, source: 'main_cash' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await checkAdvance(w.ctx.rest1, { advanceId: adv.advanceId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await decideAdvanceIssue(w.ctx.rest1, { docId: adv.docId, step: 'approve', decision: 'approved' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await setAdvanceLimit(w.ctx.purchaser, { purchaserUserId: w.ctx.purchaser.actor.userId, limit: 1 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await getMyAdvance(w.ctx.rest1)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(must(await getMyAdvance(w.ctx.purchaser2))).toBeNull(); // чужой подотчёт не виден
    const key = k();
    const first = must(await issueAdvance(w.ctx.chief, { idempotencyKey: key, purchaserUserId: w.ctx.purchaser2.actor.userId, amount: 1_000, source: 'main_cash' }));
    const replay = await issueAdvance(w.ctx.chief, { idempotencyKey: key, purchaserUserId: w.ctx.purchaser2.actor.userId, amount: 1_000, source: 'main_cash' });
    expect(replay).toMatchObject({ ok: true, data: { advanceId: first.advanceId, replayed: true } });
  });

  it('до «Получил» закупщик видит сумму выдачи («Вам выдают 50 000 ₽»), а не ноль', async () => {
    await issued(5_000_000);
    expect(must(await getMyAdvance(w.ctx.purchaser))).toMatchObject({ awaitingReceive: true, amount: 5_000_000, issued: 0 });
  });

  it('выше порога учредителя выдача ждёт утверждения, до него «Получил» невозможен', async () => {
    must(await setAdvanceLimit(w.ctx.chief, { purchaserUserId: w.ctx.purchaser.actor.userId, limit: 20_000_000 }));
    const adv = must(await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 12_000_000, source: 'main_cash' }));
    expect(adv.status).toBe('awaiting_approval');
    expect(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId })).toMatchObject({ ok: false, error: { code: 'CONFLICT', messageKey: 'advances.err.notApproved' } });
    const [doc] = await getDb().select({ status: moneyDocs.status }).from(moneyDocs).where(eq(moneyDocs.id, adv.docId));
    expect(doc.status).toBe('awaiting_approval');
  });
});

async function purchase(total: number, extra: Record<string, unknown> = {}) {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  return submitPurchase(w.ctx.purchaser, { idempotencyKey: crypto.randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.warehouse, invoiceNumber: null,
    noReceipt: false, receiptTotal: total, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: total, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: w.ctx.purchaser.now.toISOString(), ...extra });
}

describe('отчёт advances и источник задач payables.advance', () => {
  it('закупщик видит в отчёте только свой подотчёт, чужой закупщик — ничего; гл. бухгалтер — все', async () => {
    await issued();
    const rows = async (ctx: World['ctx']['chief']) => {
      const r = await runReport(ctx, { reportId: 'advances', filters: {} });
      return r.ok ? r.data.rows : [];
    };
    expect(await rows(w.ctx.purchaser)).toHaveLength(1);
    expect(await rows(w.ctx.purchaser2)).toHaveLength(0);
    expect(await rows(w.ctx.chief)).toHaveLength(1);
  });

  it('count = длине list на всех ролях мира', async () => {
    const adv = await issued();
    must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }));
    for (const ctx of Object.values(w.ctx)) {
      const list = await listMyTasks(ctx, { source: 'payables.advance' });
      const count = await countMyTasks(ctx, { source: 'payables.advance' });
      expect(count, ctx.actor.role).toBe(list.ok ? list.data.items.length : 0);
    }
  });
});

describe('тревога advance_overdue и занятый ключ', () => {
  const HOUR = 3_600_000;
  const overdue = async () => {
    const r = await listAlerts(w.ctx.chief, { type: ['advance_overdue'], status: ['open', 'waiting_explanation', 'resolved', 'auto_closed'] });
    return r.ok ? r.data.items : [];
  };
  it('не закрыт за 24 часа после «Получил» — тревога; проверка и закрытие закрывают её', async () => {
    const adv = await issued();
    must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }));
    await checkAdvancesOverdue(new Date(w.ctx.purchaser.now.getTime() + 23 * HOUR));
    expect(await overdue()).toHaveLength(0);
    w.setNow(new Date(w.ctx.purchaser.now.getTime() + 25 * HOUR));
    await checkAdvancesOverdue(w.ctx.purchaser.now);
    expect((await overdue()).map((a) => a.status)).toEqual(['open']);
    must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: k(), advanceId: adv.advanceId, amount: 5_000_000 }));
    must(await confirmAdvanceReturn(w.ctx.chief, { advanceId: adv.advanceId }));
    must(await checkAdvance(w.ctx.chief, { advanceId: adv.advanceId }));
    expect((await overdue()).map((a) => a.status)).toEqual(['auto_closed']);
  });

  it('выдача с ключом, занятым компенсацией перерасхода, — CONFLICT, а не исключение', async () => {
    const adv = await issued();
    must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }));
    expect((await purchase(6_000_000)).ok).toBe(true);
    must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: k(), advanceId: adv.advanceId, amount: 0 }));
    must(await checkAdvance(w.ctx.chief, { advanceId: adv.advanceId }));
    const again = await issueAdvance(w.ctx.chief, { idempotencyKey: `advance-owed:${adv.advanceId}`, purchaserUserId: w.ctx.purchaser2.actor.userId, amount: 1_000, source: 'main_cash' });
    expect(again).toMatchObject({ ok: false, error: { code: 'CONFLICT', messageKey: 'ledger.idempotencyKeyTaken' } });
  });
});
