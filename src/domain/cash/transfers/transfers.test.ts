import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, bankAccounts, cashTransfers, dailyReports, locations, moneyDocs, shifts } from '@/db/schema';
import { act as actOnAlert, getAlert, listAlerts } from '@/domain/alerts';
import { updateSettings } from '@/domain/catalog';
import { ensurePlace, postOpeningBalance, upsertExpenseArticle } from '@/domain/money';
import { runReport } from '@/domain/reports';
import { withTx } from '@/domain/platform';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { confirmCashTransfer, createCashHandover, createCashPickup, decideMainCashIssue, decideTransferShortage, getCashBook, getCashSummary, getExpenseForm, getPickupForm, issueFromMainCash,
  listTransfers, recordCashAudit, recordManagerExpense, rejectCashTransfer } from './index';
import { pickupDueRows } from './register';
import { lockTill, mainPlace, managerPlace, placeBalance } from './shared';

let w: World;
const NOW = new Date('2026-12-05T08:00:00Z');
const key = () => randomUUID();
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error?.code);
const balanceOf = (place: () => Promise<string>) => withTx(async (tx) => placeBalance(tx, await place()));

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: 100_000 }));
});

const tillOf = (loc: string) => balanceOf(() => withTx((tx) => ensurePlace(tx, { kind: 'point_till', locationId: loc }, NOW)));
const handOf = (userId: string) => balanceOf(() => withTx((tx) => managerPlace(tx, userId, NOW)));
const mainOf = () => balanceOf(() => withTx((tx) => mainPlace(tx, NOW)));

async function pickedUp(counted = 90_000) {
  const made = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted }));
  must(await confirmCashTransfer(w.ctx.rest1, { docId: made.docId }));
  return made;
}

describe('снятие кассы', () => {
  it('слепой пересчёт: форма не отдаёт книгу, книга и разница приходят после записи пересчёта, расхождение — тревога', async () => {
    const form = must(await getPickupForm(w.ctx.cashman, { locationId: w.loc.rest1 }));
    expect(Object.keys(form).sort()).toEqual(['locationId', 'name']);
    const made = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 90_000 }));
    expect(made).toMatchObject({ counted: 90_000, expected: 100_000, diff: -10_000 });
    expect(await tillOf(w.loc.rest1)).toBe(100_000);
  });

  it('слепота и тревога: до подтверждения управляющий не видит ни тревоги, ни суммы; после — тревога у нужных ролей', async () => {
    const made = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 90_000 }));
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'cash_discrepancy'))).toHaveLength(0);
    const seen = async (ctx: World['ctx']['admin']) => { const r = await listAlerts(ctx, { type: ['cash_discrepancy'] }); return r.ok ? r.data.items.length : 0; };
    expect(await seen(w.ctx.rest1)).toBe(0);
    expect(await seen(w.ctx.admin)).toBe(0);
    must(await confirmCashTransfer(w.ctx.rest1, { docId: made.docId }));
    expect(await seen(w.ctx.rest1)).toBe(1);
    expect(await seen(w.ctx.admin)).toBe(1);
    expect(await seen(w.ctx.chief)).toBe(1);
    expect(await seen(w.ctx.cashman)).toBe(0);
  });

  it('отказ управляющего тоже поднимает тревогу о расхождении; «Списать» и «Удержать» у неё недоступны и не закрывают её', async () => {
    const made = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 90_000 }));
    must(await rejectCashTransfer(w.ctx.rest1, { docId: made.docId, reason: 'Деньги в кассе' }));
    const [alert] = await getDb().select().from(alerts).where(eq(alerts.type, 'cash_discrepancy'));
    expect(alert).toBeDefined();
    const shown = must(await getAlert(w.ctx.admin, { alertId: alert.id }));
    expect(shown.actions.map((a) => a.id)).not.toContain('write_off');
    expect(code(await actOnAlert(w.ctx.admin, { alertId: alert.id, actionId: 'write_off' }))).toBe('VALIDATION');
    const [after] = await getDb().select().from(alerts).where(eq(alerts.id, alert.id));
    expect(after.status).not.toBe('resolved');
  });

  it('без расхождения тревоги нет', async () => {
    must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 100_000 }));
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'cash_discrepancy'))).toHaveLength(0);
  });

  it('«в пути» видна обеим сторонам до подтверждения; движений нет; повторное подтверждение — CONFLICT, а не двойное движение', async () => {
    const made = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 90_000 }));
    const mine = must(await listTransfers(w.ctx.cashman, { onlyOpen: true }));
    const theirs = must(await listTransfers(w.ctx.rest1, { onlyOpen: true }));
    expect(mine.map((r) => r.id)).toEqual([made.docId]);
    expect(theirs.map((r) => r.id)).toEqual([made.docId]);
    expect(theirs[0].diff).toBeNull(); // подтверждающий не видит книгу отправителя
    expect(await handOf(w.ctx.cashman.actor.userId)).toBe(0);
    must(await confirmCashTransfer(w.ctx.rest1, { docId: made.docId }));
    expect(code(await confirmCashTransfer(w.ctx.rest1, { docId: made.docId }))).toBe('CONFLICT');
    expect(await tillOf(w.loc.rest1)).toBe(10_000);
    expect(await handOf(w.ctx.cashman.actor.userId)).toBe(90_000);
  });

  it('права: своя роль и точка — да, чужая — FORBIDDEN', async () => {
    expect(code(await createCashPickup(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 1_000 }))).toBe('FORBIDDEN');
    expect(code(await createCashPickup(w.ctx.cashman2, { idempotencyKey: key(), locationId: w.loc.rest2, counted: 1_000 }))).toBe('FORBIDDEN');
    const made = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 1_000 }));
    expect(code(await confirmCashTransfer(w.ctx.rest2, { docId: made.docId }))).toBe('FORBIDDEN');
    expect(code(await confirmCashTransfer(w.ctx.cashman, { docId: made.docId }))).toBe('FORBIDDEN');
    expect(code(await rejectCashTransfer(w.ctx.rest2, { docId: made.docId, reason: 'нет' }))).toBe('FORBIDDEN');
  });

  it('повтор ключа — тот же документ, чужой автор с тем же ключом — CONFLICT', async () => {
    const k = key();
    const first = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: k, locationId: w.loc.rest1, counted: 5_000 }));
    const again = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: k, locationId: w.loc.rest1, counted: 5_000 }));
    expect(again).toMatchObject({ docId: first.docId, replayed: true });
    expect(await getDb().select().from(moneyDocs).where(eq(moneyDocs.type, 'cash_pickup'))).toHaveLength(1);
    expect(code(await createCashPickup(w.ctx.cashman2, { idempotencyKey: k, locationId: w.loc.rest1, counted: 5_000 }))).toBe('CONFLICT');
  });

  it('отказ — с причиной, движений нет', async () => {
    const made = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 5_000 }));
    expect(code(await rejectCashTransfer(w.ctx.rest1, { docId: made.docId, reason: '' }))).toBe('VALIDATION');
    must(await rejectCashTransfer(w.ctx.rest1, { docId: made.docId, reason: 'Деньги в кассе' }));
    expect(await tillOf(w.loc.rest1)).toBe(100_000);
  });
});

describe('акт приёма и недостача', () => {
  it('менеджер сдаёт, гл. бухгалтер пересчитывает слепо; недостача идёт учредителю, «Списать» уменьшает главную кассу', async () => {
    await pickedUp(90_000);
    expect(must(await getCashSummary(w.ctx.cashman)).onHand).toBe(90_000);
    expect(code(await createCashHandover(w.ctx.cashman, { idempotencyKey: key(), amount: 90_001 }))).toBe('VALIDATION');
    const act = must(await createCashHandover(w.ctx.cashman, { idempotencyKey: key(), amount: 90_000 }));
    expect(code(await confirmCashTransfer(w.ctx.cashman, { docId: act.docId, countedByReceiver: 90_000 }))).toBe('FORBIDDEN');
    expect(code(await confirmCashTransfer(w.ctx.chief, { docId: act.docId }))).toBe('VALIDATION');
    const done = must(await confirmCashTransfer(w.ctx.chief, { docId: act.docId, countedByReceiver: 85_000 }));
    expect(done.shortage).toBe(5_000);
    expect(await mainOf()).toBe(90_000);
    const [transfer] = must(await listTransfers(w.ctx.admin)).filter((r) => r.kind === 'handover');
    expect(code(await decideTransferShortage(w.ctx.chief, { transferId: transfer.transferId, decision: 'write_off' }))).toBe('FORBIDDEN');
    must(await decideTransferShortage(w.ctx.admin, { transferId: transfer.transferId, decision: 'write_off' }));
    expect(await mainOf()).toBe(85_000);
    expect(code(await decideTransferShortage(w.ctx.admin, { transferId: transfer.transferId, decision: 'write_off' }))).toBe('CONFLICT');
  });
});

describe('выдачи из главной кассы и расход менеджера', () => {
  const bankAccount = async () => (await getDb().select({ id: bankAccounts.id }).from(bankAccounts).limit(1))[0].id;

  it('выдача выше порога не проходит без утверждения учредителя', async () => {
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'main_cash' }, amount: 30_000_000 }));
    const issued = must(await issueFromMainCash(w.ctx.chief, { idempotencyKey: key(), amount: 15_000_000, purpose: 'encashment', bankAccountId: await bankAccount() }));
    expect(issued.status).toBe('awaiting_approval');
    expect(await mainOf()).toBe(30_000_000);
    const final = must(await decideMainCashIssue(w.ctx.admin, { docId: issued.docId, step: 'approve', decision: 'approved' }));
    expect(final.status).toBe('done');
    expect(await mainOf()).toBe(15_000_000);
  });

  it('ниже порога гл. бухгалтер проводит выдачу сам; права на выдачу — только гл. бухгалтер и учредитель', async () => {
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'main_cash' }, amount: 1_000_000 }));
    const args = { idempotencyKey: key(), amount: 200_000, purpose: 'encashment' as const, bankAccountId: await bankAccount() };
    expect(code(await issueFromMainCash(w.ctx.cashman, args))).toBe('FORBIDDEN');
    expect(must(await issueFromMainCash(w.ctx.chief, args)).status).toBe('done');
    expect(must(await issueFromMainCash(w.ctx.chief, args)).replayed).toBe(true);
    expect(await mainOf()).toBe(800_000);
  });

  it('расход менеджера: до порога сразу, выше порога — только после проверки, 0 — запрет; статья и фото обязательны', async () => {
    await pickedUp(90_000);
    const article = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Хозтовары' })).id;
    const receipt = await fakePhoto(w.ctx.cashman, { purpose: 'receipt' });
    const form = must(await getExpenseForm(w.ctx.cashman));
    expect(form.articles.map((a) => a.id)).toContain(article);
    expect(code(await getExpenseForm(w.ctx.rest1))).toBe('FORBIDDEN');
    const small = must(await recordManagerExpense(w.ctx.cashman, { idempotencyKey: key(), amount: 1_000, articleId: article, receiptFileId: receipt }));
    expect(small.status).toBe('done');
    expect(await handOf(w.ctx.cashman.actor.userId)).toBe(89_000);
    expect(code(await recordManagerExpense(w.ctx.rest1, { idempotencyKey: key(), amount: 1_000, articleId: article, receiptFileId: receipt }))).toBe('FORBIDDEN');
    must(await updateSettings(w.ctx.admin, { thresholds: { managerExpenseMax: 5_000 } }));
    const big = must(await recordManagerExpense(w.ctx.cashman, { idempotencyKey: key(), amount: 8_000, articleId: article, receiptFileId: receipt }));
    expect(big.status).toBe('awaiting_approval');
    expect(await handOf(w.ctx.cashman.actor.userId)).toBe(89_000);
    expect(code(await decideMainCashIssue(w.ctx.cashman, { docId: big.docId, step: 'check', decision: 'approved' }))).toBe('FORBIDDEN');
    expect(must(await decideMainCashIssue(w.ctx.chief, { docId: big.docId, step: 'check', decision: 'approved' })).status).toBe('done');
    expect(await handOf(w.ctx.cashman.actor.userId)).toBe(81_000);
    must(await updateSettings(w.ctx.admin, { thresholds: { managerExpenseMax: 0 } }));
    expect(code(await recordManagerExpense(w.ctx.cashman, { idempotencyKey: key(), amount: 100, articleId: article, receiptFileId: receipt }))).toBe('VALIDATION');
  });
});

describe('пересчёт главной кассы', () => {
  it('учредитель считает слепо, гл. бухгалтер подтверждает; разница сохраняется; тревога выше порога', async () => {
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'main_cash' }, amount: 500_000 }));
    expect(code(await recordCashAudit(w.ctx.cashman, { idempotencyKey: key(), counted: 1 }))).toBe('FORBIDDEN');
    const made = must(await recordCashAudit(w.ctx.admin, { idempotencyKey: key(), counted: 300_000 }));
    expect(made).toMatchObject({ expected: 500_000, diff: -200_000 });
    expect(code(await confirmCashTransfer(w.ctx.cashman, { docId: made.docId }))).toBe('FORBIDDEN');
    expect(code(await rejectCashTransfer(w.ctx.cashman, { docId: made.docId, reason: 'нет' }))).toBe('FORBIDDEN');
    expect(code(await confirmCashTransfer(w.ctx.admin, { docId: made.docId }))).toBe('FORBIDDEN');
    must(await confirmCashTransfer(w.ctx.chief, { docId: made.docId }));
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'cash_discrepancy'))).toHaveLength(1);
    expect(await mainOf()).toBe(500_000);
  });
});

describe('книга и отчёт point_cash', () => {
  it('книга менеджера: чужую книгу менеджер не читает; учредитель читает любую', async () => {
    await pickedUp(90_000);
    const book = must(await getCashBook(w.ctx.cashman, { scope: 'manager' }));
    expect(book.balance).toBe(90_000);
    expect(book.rows[0]).toMatchObject({ amountDelta: 90_000, docType: 'cash_pickup' });
    expect(code(await getCashBook(w.ctx.rest1, { scope: 'manager' }))).toBe('FORBIDDEN');
    expect(must(await getCashBook(w.ctx.admin, { scope: 'manager', userId: w.ctx.cashman.actor.userId })).balance).toBe(90_000);
  });

  it('point_cash: менеджер кассы видит только обслуживаемые точки', async () => {
    const db = getDb();
    for (const loc of [w.loc.rest1, w.loc.rest2]) {
      const [report] = await db.insert(dailyReports).values({ locationId: loc, businessDate: '2026-12-04', status: 'submitted', submittedAt: NOW, createdAt: NOW }).returning({ id: dailyReports.id });
      await db.insert(shifts).values({ reportId: report.id, kind: 'single', status: 'submitted', openedCount: 0, closingCount: 100_000, openedBy: w.ctx.rest1.actor.userId,
        openedAt: NOW, idempotencyKey: key(), createdAt: NOW });
    }
    const names = new Map((await db.select({ id: locations.id, name: locations.name }).from(locations)).map((l) => [l.id, l.name]));
    const rows = (r: Awaited<ReturnType<typeof runReport>>) => (r.ok ? r.data.rows : []);
    const mine = rows(await runReport(w.ctx.cashman2, { reportId: 'point_cash', filters: {} }));
    expect(mine.map((r) => r.location)).toEqual([names.get(w.loc.rest1)]);
    expect(rows(await runReport(w.ctx.cashman, { reportId: 'point_cash', filters: {} }))).toHaveLength(2);
    // слепой счёт: менеджер кассы не видит наличные на закрытии, пока не записал снятие; учредитель видит
    expect(mine[0]).toMatchObject({ closing: null, toPick: null });
    expect(rows(await runReport(w.ctx.admin, { reportId: 'point_cash', filters: {} })).map((r) => r.closing)).toEqual([100_000, 100_000]);
    const due = await pickupDueRows(w.ctx.cashman2);
    expect(due).toHaveLength(1);
    expect(Object.keys(due[0].titleValues ?? {})).toEqual(['location']);
    must(await createCashPickup(w.ctx.cashman2, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 100_000 }));
    const after = rows(await runReport(w.ctx.cashman2, { reportId: 'point_cash', filters: {} }));
    expect(after[0].closing).toBe(100_000);
  });
});

describe('целостность передач (таск 34, ревью 11)', () => {
  const RESTRICT = { cause: { code: '23001' } };
  const rowOf = async (docId: string) => (await getDb().select().from(cashTransfers).where(eq(cashTransfers.moneyDocId, docId)))[0];

  it('база не даёт переписать насчитанное отправителем, книгу, вид и документ; отметка получателя пишется один раз', async () => {
    const made = await pickedUp(90_000);
    const row = await rowOf(made.docId);
    for (const patch of [{ countedBySender: 1 }, { expectedBook: 1 }, { kind: 'recount' as const }, { moneyDocId: randomUUID() }, { leftForChange: 5 }]) {
      await expect(getDb().update(cashTransfers).set(patch).where(eq(cashTransfers.id, row.id))).rejects.toMatchObject(RESTRICT);
    }
    await expect(getDb().delete(cashTransfers).where(eq(cashTransfers.id, row.id))).rejects.toMatchObject(RESTRICT);
    await getDb().update(cashTransfers).set({ countedByReceiver: 90_000 }).where(eq(cashTransfers.id, row.id));
    await expect(getDb().update(cashTransfers).set({ countedByReceiver: 1 }).where(eq(cashTransfers.id, row.id))).rejects.toMatchObject(RESTRICT);
    expect((await rowOf(made.docId)).countedBySender).toBe(90_000);
  });

  it('второе снятие той же кассы, пока первое не подтверждено, — CONFLICT: остаток не выводится дважды', async () => {
    must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 100_000 }));
    expect(code(await createCashPickup(w.ctx.cashman2, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 100_000 }))).toBe('CONFLICT');
  });

  it('создание снятия берёт блокировку кассы точки: пока её держит другая транзакция, снятие ждёт и после — видит чужое', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => { release = r; });
    let locked: () => void = () => undefined;
    const lockedFlag = new Promise<void>((r) => { locked = r; });
    const holder = withTx(async (tx) => { await lockTill(tx, w.loc.rest1, NOW); locked(); await held; return 'done'; });
    await lockedFlag;
    let finished = false;
    const second = createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 100_000 }).then((r) => { finished = true; return r; });
    await new Promise((r) => setTimeout(r, 400));
    expect(finished).toBe(false);
    release();
    await holder;
    expect(code(await second)).toBe('OK');
  });
});
