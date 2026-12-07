import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, bankAccounts, bankLineDecisions, bankLines, bankStatements, moneyDocs, users } from '@/db/schema';
import { act, listAlerts } from '@/domain/alerts';
import { getSettings, updateSettings } from '@/domain/catalog';
import { closePeriod, decideClosedEdit, getWhereMoney, postOpeningBalance, requestClosedEdit } from '@/domain/money';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import { cancelPlannedPayment, createFounderPayout, createPlannedPayment, decideFounderPayout, getFounderOverview, listPlannedPayments, listSettleCandidates, settlePlannedPayment, splitOf, takeableOf } from './index';

let w: World;
const T0 = new Date('2026-12-04T07:00:00Z');
const MAIN = 500_000_000;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: MAIN });
});

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey ?? ''}`);
  return r.data;
};
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error?.code);
const mainCash = async () => must(await getWhereMoney(w.ctx.chief)).groups.find((g) => g.kind === 'main_cash')?.total ?? 0;
const payout = (ctx: Ctx, amount: number, payeeUserId: Id = w.ctx.admin.actor.userId, extra = {}) =>
  createFounderPayout(ctx, { idempotencyKey: randomUUID(), amount, payeeUserId, source: 'main_cash', ...extra });
const confirm = (ctx: Ctx, docId: Id, decision: 'approved' | 'rejected' = 'approved') => decideFounderPayout(ctx, { docId, decision });
const founderAlerts = async () => must(await listAlerts(w.ctx.admin2, { type: ['founder_payout'], status: ['open'], limit: 50 })).items;
const threshold = async () => (await getSettings()).thresholds.founderPayoutBothMin;

describe('выплата учредителю: создание и права', () => {
  it('создаёт гл. бухгалтер; чужие роли — FORBIDDEN; движений и тревоги-«лишней» нет, пока не подтверждено', async () => {
    for (const who of [w.ctx.purchaser, w.ctx.rest1, w.ctx.cashman, w.ctx.ipacc]) expect(code(await payout(who, 1_000_00))).toBe('FORBIDDEN');
    const made = must(await payout(w.ctx.chief, 1_000_00));
    expect(made).toMatchObject({ status: 'awaiting_approval', both: false, replayed: false });
    expect(await mainCash()).toBe(MAIN);
    expect((await founderAlerts()).length).toBe(1);
  });

  it('получатель — только действующий учредитель', async () => {
    const bad = await payout(w.ctx.chief, 1_000_00, w.ctx.purchaser.actor.userId);
    expect(bad).toMatchObject({ ok: false, error: { code: 'VALIDATION', messageKey: 'founders.err.payeeNotFounder' } });
  });

  it('повтор ключа тем же автором — тот же документ; чужой автор с тем же ключом — отказ', async () => {
    const key = randomUUID();
    const one = must(await createFounderPayout(w.ctx.chief, { idempotencyKey: key, amount: 5_00, payeeUserId: w.ctx.admin.actor.userId, source: 'main_cash' }));
    const two = must(await createFounderPayout(w.ctx.chief, { idempotencyKey: key, amount: 5_00, payeeUserId: w.ctx.admin.actor.userId, source: 'main_cash' }));
    expect(two).toMatchObject({ docId: one.docId, replayed: true });
    expect(code(await createFounderPayout(w.ctx.admin, { idempotencyKey: key, amount: 5_00, payeeUserId: w.ctx.admin2.actor.userId, source: 'main_cash' }))).not.toBe('OK');
    expect(await getDb().select().from(moneyDocs).where(eq(moneyDocs.type, 'founder_payout'))).toHaveLength(1);
  });
});

describe('порог двух подписей (founderPayoutBothMin из настроек)', () => {
  it('ниже порога — подтверждает один учредитель, не получатель; гл. бухгалтер не подтверждает', async () => {
    const below = (await threshold()) - 1;
    const made = must(await payout(w.ctx.chief, below));
    expect(made.both).toBe(false);
    expect(code(await confirm(w.ctx.chief, made.docId))).toBe('FORBIDDEN');
    expect(code(await confirm(w.ctx.admin, made.docId))).toBe('FORBIDDEN'); // получатель своей выплаты
    expect(await confirm(w.ctx.admin, made.docId)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', messageKey: 'money.err.ownRequest' } });
    expect(must(await confirm(w.ctx.admin2, made.docId))).toMatchObject({ status: 'done', complete: true });
    expect(await mainCash()).toBe(MAIN - below);
  });

  it('на пороге и выше — нужны оба: сначала не получатель, вторым получатель; один и тот же человек дважды — нет', async () => {
    const atMin = await threshold();
    const made = must(await payout(w.ctx.chief, atMin));
    expect(made.both).toBe(true);
    expect(code(await confirm(w.ctx.admin, made.docId))).toBe('FORBIDDEN'); // первым получатель не открывает
    expect(must(await confirm(w.ctx.admin2, made.docId))).toMatchObject({ status: 'awaiting_approval', complete: false });
    expect(await mainCash()).toBe(MAIN);
    expect(code(await confirm(w.ctx.admin2, made.docId))).toBe('FORBIDDEN');
    expect(must(await confirm(w.ctx.admin, made.docId))).toMatchObject({ status: 'done', complete: true });
    expect(await mainCash()).toBe(MAIN - atMin);
  });

  it('порог меняется настройкой, а не кодом', async () => {
    must(await updateSettings(w.ctx.admin, { thresholds: { founderPayoutBothMin: 100_00 } }));
    expect(must(await payout(w.ctx.chief, 100_00)).both).toBe(true);
    expect(must(await payout(w.ctx.chief, 99_99)).both).toBe(false);
  });

  it('кнопка тревоги подтверждает; после первой из двух подписей тревога переходит ко второму', async () => {
    const made = must(await payout(w.ctx.chief, await threshold()));
    const first = (await founderAlerts())[0];
    must(await act(w.ctx.admin2, { alertId: first.id, actionId: 'confirm' }));
    const next = await founderAlerts();
    expect(next).toHaveLength(1);
    expect(next[0].id).not.toBe(first.id);
    must(await act(w.ctx.admin, { alertId: next[0].id, actionId: 'confirm' }));
    expect((await getDb().select().from(moneyDocs).where(eq(moneyDocs.id, made.docId)))[0].status).toBe('done');
    expect(await founderAlerts()).toHaveLength(0);
  });

  it('получатель не может подтвердить кнопкой тревоги своей выплаты; отказ закрывает выплату без движений', async () => {
    const made = must(await payout(w.ctx.chief, 1_000_00));
    const alert = (await founderAlerts())[0];
    expect(code(await act(w.ctx.admin, { alertId: alert.id, actionId: 'confirm' }))).toBe('FORBIDDEN');
    must(await act(w.ctx.admin2, { alertId: alert.id, actionId: 'reject', comment: 'не согласовано' }));
    expect((await getDb().select().from(moneyDocs).where(eq(moneyDocs.id, made.docId)))[0].status).toBe('rejected');
    expect(await mainCash()).toBe(MAIN);
  });
});

describe('50/50 и «можно забрать» (M.3.5)', () => {
  it('разница между учредителями: 600 000 и 400 000 ₽ — разрыв 200 000 ₽, отстаёт получивший меньше', () => {
    const split = splitOf([{ userId: 'a', name: 'А', total: 60_000_000 }, { userId: 'b', name: 'Б', total: 40_000_000 }]);
    expect(split).toMatchObject({ total: 100_000_000, diff: 20_000_000, behindUserId: 'b' });
    expect(splitOf([{ userId: 'a', name: 'А', total: 5_000 }, { userId: 'b', name: 'Б', total: 5_000 }])).toMatchObject({ diff: 0, behindUserId: null });
  });

  it('можно забрать = касса + менеджеры + счета − календарь − неснижаемый остаток; меньше нуля — нехватка', () => {
    const base = { mainCash: 500_000_000, managers: 30_000_000, accounts: 120_000_000, calendar: 150_000_000, reserve: 200_000_000 };
    expect(takeableOf(base)).toMatchObject({ available: 300_000_000, canTake: 300_000_000, shortfall: 0 });
    expect(takeableOf({ ...base, calendar: 600_000_000 })).toMatchObject({ available: -150_000_000, canTake: 0, shortfall: 150_000_000 });
  });

  it('экран: числа берутся из мест денег, календаря и плановых платежей', async () => {
    must(await createPlannedPayment(w.ctx.chief, { idempotencyKey: randomUUID(), direction: 'out', dueDate: '2026-12-10', amount: 10_000_000, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, title: 'Налог ИП' }));
    must(await createPlannedPayment(w.ctx.chief, { idempotencyKey: randomUUID(), direction: 'out', dueDate: '2027-02-01', amount: 99_000_000, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, title: 'Далеко' }));
    const made = must(await payout(w.ctx.chief, 30_000_000, w.ctx.admin.actor.userId));
    must(await confirm(w.ctx.admin2, made.docId)); // 300 000 ₽ = порог по умолчанию — нужны оба
    must(await confirm(w.ctx.admin, made.docId));
    const view = must(await getFounderOverview(w.ctx.chief));
    expect(view.takeable).toMatchObject({ mainCash: MAIN - 30_000_000, calendar: 10_000_000, reserve: 200_000_000, available: MAIN - 30_000_000 - 10_000_000 - 200_000_000 });
    expect(view.ytd).toBe(30_000_000);
    expect(view.months).toMatchObject([{ month: '2026-12', total: 30_000_000 }]);
    expect(view.split.behindUserId).toBe(w.ctx.admin2.actor.userId);
  });

  it('роли без денег и без права на выплаты экран не видят', async () => {
    for (const who of [w.ctx.purchaser, w.ctx.rest1, w.ctx.cashman, w.ctx.ipacc, w.ctx.warehouse]) expect(code(await getFounderOverview(who))).toBe('FORBIDDEN');
    expect(code(await getFounderOverview(w.ctx.chief))).toBe('OK');
    expect(code(await getFounderOverview(w.ctx.admin))).toBe('OK');
  });
});

describe('плановые платежи (M-66)', () => {
  const create = (ctx: Ctx, extra = {}) => createPlannedPayment(ctx, { idempotencyKey: randomUUID(), direction: 'out', dueDate: '2026-12-08', amount: 500_00, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, title: 'Аренда', ...extra });

  it('создаёт гл. бухгалтер и учредитель; остальные — FORBIDDEN; повтор ключа не задваивает', async () => {
    for (const who of [w.ctx.purchaser, w.ctx.rest1, w.ctx.cashman, w.ctx.ipacc]) expect(code(await create(who))).toBe('FORBIDDEN');
    const key = randomUUID();
    const one = must(await create(w.ctx.chief, { idempotencyKey: key }));
    expect(must(await create(w.ctx.chief, { idempotencyKey: key })).id).toBe(one.id);
    expect(code(await create(w.ctx.admin, { idempotencyKey: key }))).toBe('CONFLICT');
    expect(code(await create(w.ctx.admin))).toBe('OK');
    expect(code(await listPlannedPayments(w.ctx.rest1))).toBe('FORBIDDEN');
  });

  it('в календаре: просроченные отдельно от окна, поступления не уменьшают «можно забрать»', async () => {
    must(await create(w.ctx.chief, { dueDate: '2026-12-01' }));
    must(await create(w.ctx.chief, { direction: 'in', amount: 900_00 }));
    const cal = must(await listPlannedPayments(w.ctx.chief));
    expect(cal).toMatchObject({ outTotal: 500_00, inTotal: 900_00 });
    expect(cal.open.filter((r) => r.overdue)).toHaveLength(1);
  });

  it('сумма строки выписки сверяется с плановой: расхождение — отказ с цифрами, гасится только явным подтверждением', async () => {
    const db = getDb();
    const [account] = await db.select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
    const [st] = await db.insert(bankStatements).values({ bankAccountId: account.id, legalEntityId: account.legalEntityId, periodFrom: '2026-12-01', periodTo: '2026-12-07', format: '1c',
      fileSha: randomUUID(), uploadedBy: w.ctx.chief.actor.userId, createdAt: T0 }).returning();
    const [line] = await db.insert(bankLines).values({ statementId: st.id, bankAccountId: account.id, legalEntityId: account.legalEntityId, lineHash: randomUUID(),
      date: '2026-12-08', direction: 'out', amount: 480_00, createdAt: T0 }).returning();
    const planned = must(await create(w.ctx.chief));
    const refused = await settlePlannedPayment(w.ctx.chief, { id: planned.id, bankLineId: line.id });
    expect(refused).toMatchObject({ ok: false, error: { code: 'VALIDATION', messageKey: 'founders.err.amountDiffers', meta: { planned: 500_00, line: 480_00 } } });
    expect(must(await listPlannedPayments(w.ctx.chief)).outTotal).toBe(500_00);
    expect(code(await settlePlannedPayment(w.ctx.chief, { id: planned.id, bankLineId: line.id, confirmDifference: true }))).toBe('OK');
    expect(must(await listPlannedPayments(w.ctx.chief)).outTotal).toBe(0);
  });

  it('гасится строкой выписки того же ИП и направления; одна строка — одна запись; отмена — с причиной', async () => {
    const db = getDb();
    const [account] = await db.select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
    const [st] = await db.insert(bankStatements).values({ bankAccountId: account.id, legalEntityId: account.legalEntityId, periodFrom: '2026-12-01', periodTo: '2026-12-07', format: '1c',
      fileSha: randomUUID(), uploadedBy: w.ctx.chief.actor.userId, createdAt: T0 }).returning();
    const line = async (direction: 'in' | 'out') => (await db.insert(bankLines).values({ statementId: st.id, bankAccountId: account.id, legalEntityId: account.legalEntityId, lineHash: randomUUID(),
      date: '2026-12-08', direction, amount: 500_00, createdAt: T0 }).returning())[0].id;
    const planned = must(await create(w.ctx.chief));
    expect(code(await settlePlannedPayment(w.ctx.chief, { id: planned.id, bankLineId: await line('in') }))).toBe('VALIDATION');
    const outLine = await line('out');
    expect(code(await settlePlannedPayment(w.ctx.rest1, { id: planned.id, bankLineId: outLine }))).toBe('FORBIDDEN');
    expect(code(await settlePlannedPayment(w.ctx.chief, { id: planned.id, bankLineId: outLine }))).toBe('OK');
    expect(code(await settlePlannedPayment(w.ctx.chief, { id: planned.id, bankLineId: outLine }))).toBe('CONFLICT');
    expect(must(await listPlannedPayments(w.ctx.chief)).outTotal).toBe(0);
    const second = must(await create(w.ctx.chief));
    expect(code(await settlePlannedPayment(w.ctx.chief, { id: second.id, bankLineId: outLine }))).toBe('CONFLICT');
    expect(code(await cancelPlannedPayment(w.ctx.chief, { id: second.id, reason: 'ок' }))).toBe('VALIDATION');
    expect(code(await cancelPlannedPayment(w.ctx.chief, { id: second.id, reason: 'платёж отменён' }))).toBe('OK');
    expect(code(await cancelPlannedPayment(w.ctx.chief, { id: second.id, reason: 'платёж отменён' }))).toBe('CONFLICT');
  });
});

describe('тревога closed_period_edit (M-65)', () => {
  const day = () => ({ kind: 'day' as const, scopeKey: w.loc.rest1, periodKey: '2026-12-03' });
  const open = async () => (await getDb().select().from(alerts).where(eq(alerts.type, 'closed_period_edit')));

  it('просьба о правке закрытого периода поднимает тревогу; разрешение кнопкой решает просьбу и закрывает тревогу', async () => {
    await withTx((tx) => closePeriod(tx, { now: T0 }, day()));
    const requestId = randomUUID();
    must(await requestClosedEdit(w.ctx.chief, { idempotencyKey: requestId, ...day(), reason: 'ошибка в Z-отчёте' }));
    const [alert] = await open();
    expect(alert).toMatchObject({ status: 'open', data: expect.objectContaining({ requestId, selfApproved: false }) });
    expect(code(await act(w.ctx.chief, { alertId: alert.id, actionId: 'allow' }))).toBe('FORBIDDEN');
    must(await act(w.ctx.admin, { alertId: alert.id, actionId: 'allow' }));
    // повторное решение уже невозможно: просьба разрешена кнопкой тревоги
    expect(code(await decideClosedEdit(w.ctx.admin2, { requestId, decision: 'approved' }))).toBe('CONFLICT');
  });

  it('решение напрямую (без тревоги) закрывает тревогу; отказ кнопкой — отказ по просьбе', async () => {
    await withTx((tx) => closePeriod(tx, { now: T0 }, day()));
    const requestId = randomUUID();
    must(await requestClosedEdit(w.ctx.chief, { idempotencyKey: requestId, ...day(), reason: 'ошибка в Z-отчёте' }));
    must(await decideClosedEdit(w.ctx.admin, { requestId, decision: 'rejected' }));
    expect((await open())[0].status).toBe('auto_closed');
  });

  it('учредитель правит сам — тревога сообщает («Принято»), решать нечего', async () => {
    await withTx((tx) => closePeriod(tx, { now: T0 }, day()));
    must(await requestClosedEdit(w.ctx.admin, { idempotencyKey: randomUUID(), ...day(), reason: 'правлю сам' }));
    const [alert] = await open();
    expect(alert.data).toMatchObject({ selfApproved: true });
    expect(code(await act(w.ctx.admin2, { alertId: alert.id, actionId: 'allow' }))).toBe('VALIDATION');
    expect(code(await act(w.ctx.admin2, { alertId: alert.id, actionId: 'accepted' }))).toBe('OK');
  });

  it('повтор той же просьбы не создаёт вторую тревогу', async () => {
    await withTx((tx) => closePeriod(tx, { now: T0 }, day()));
    const requestId = randomUUID();
    for (let i = 0; i < 2; i += 1) must(await requestClosedEdit(w.ctx.chief, { idempotencyKey: requestId, ...day(), reason: 'ошибка в Z-отчёте' }));
    expect(await open()).toHaveLength(1);
  });
});

describe('кнопка подписи в сводке (canConfirm)', () => {
  it('выше порога: первым подписывает не получатель, вторым — получатель; свою подпись повторно не ставят', async () => {
    const made = must(await payout(w.ctx.chief, (await threshold()) + 1_00));
    const can = async (ctx: Ctx) => must(await getFounderOverview(ctx)).payouts.find((p) => p.id === made.docId)?.canConfirm;
    expect([await can(w.ctx.admin), await can(w.ctx.admin2), await can(w.ctx.chief)]).toEqual([false, true, false]);
    must(await confirm(w.ctx.admin2, made.docId));
    expect([await can(w.ctx.admin), await can(w.ctx.admin2)]).toEqual([true, false]);
  });
});

describe('кандидаты на гашение плановой записи', () => {
  const create = (ctx: Ctx) => createPlannedPayment(ctx, { idempotencyKey: randomUUID(), direction: 'out', dueDate: '2026-12-08', amount: 500_00, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, title: 'Аренда' });
  it('только строки того же ИП и направления, ещё не гасящие другую запись; чужая роль — FORBIDDEN', async () => {
    const db = getDb();
    const [account] = await db.select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
    const [st] = await db.insert(bankStatements).values({ bankAccountId: account.id, legalEntityId: account.legalEntityId, periodFrom: '2026-12-01', periodTo: '2026-12-07', format: '1c',
      fileSha: randomUUID(), uploadedBy: w.ctx.chief.actor.userId, createdAt: T0 }).returning();
    const line = async (direction: 'in' | 'out') => (await db.insert(bankLines).values({ statementId: st.id, bankAccountId: account.id, legalEntityId: account.legalEntityId, lineHash: randomUUID(),
      date: '2026-12-08', direction, amount: 500_00, createdAt: T0 }).returning())[0].id;
    const [outA, outB] = [await line('out'), await line('out')];
    await line('in');
    const first = must(await create(w.ctx.chief));
    const second = must(await create(w.ctx.chief));
    expect(must(await listSettleCandidates(w.ctx.chief, first.id)).map((l) => l.id).sort()).toEqual([outA, outB].sort());
    must(await settlePlannedPayment(w.ctx.chief, { id: first.id, bankLineId: outA }));
    expect(must(await listSettleCandidates(w.ctx.chief, second.id)).map((l) => l.id)).toEqual([outB]);
    expect(code(await listSettleCandidates(w.ctx.rest1, second.id))).toBe('FORBIDDEN');
  });

  it('строки «Уже учтён в ERP» и исключённые не предлагаются; возвращённая к разбору — снова да', async () => {
    const db = getDb();
    const [account] = await db.select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
    const [st] = await db.insert(bankStatements).values({ bankAccountId: account.id, legalEntityId: account.legalEntityId, periodFrom: '2026-12-01', periodTo: '2026-12-07', format: '1c',
      fileSha: randomUUID(), uploadedBy: w.ctx.chief.actor.userId, createdAt: T0 }).returning();
    const line = async (...decisions: { status: 'to_sort' | 'excluded'; note?: string }[]) => {
      const [l] = await db.insert(bankLines).values({ statementId: st.id, bankAccountId: account.id, legalEntityId: account.legalEntityId, lineHash: randomUUID(),
        date: '2026-12-08', direction: 'out', amount: 500_00, createdAt: T0 }).returning();
      for (const d of decisions) await db.insert(bankLineDecisions).values({ lineId: l.id, status: d.status, note: d.note ?? null, at: T0 });
      return l.id;
    };
    const open = await line({ status: 'to_sort' });
    await line({ status: 'to_sort' }, { status: 'excluded', note: 'alreadyInErp' });
    await line({ status: 'excluded', note: 'ownTransfer' });
    const reopened = await line({ status: 'excluded', note: 'alreadyInErp' }, { status: 'to_sort' });
    const planned = must(await create(w.ctx.chief));
    expect(must(await listSettleCandidates(w.ctx.chief, planned.id)).map((l) => l.id).sort()).toEqual([open, reopened].sort());
  });
});

const deactivate = (ctx: Ctx) => getDb().update(users).set({ isActive: false }).where(eq(users.id, ctx.actor.userId));

describe('выплата учредителю: матрица «кто создал × кто получатель × порог» (M-63)', () => {
  // Получатель не открывает подтверждение, автор не подписывает вообще; выше порога — два разных учредителя (получатель вторым).
  type Cell = { name: string; chief: boolean; author: 'chief' | 'admin'; payee: 'admin' | 'admin2'; above: boolean; result: 'done' | 'founders.err.noSigners' };
  const cells: Cell[] = [
    { name: 'гл. бухгалтер есть, получатель A, ниже', chief: true, author: 'chief', payee: 'admin', above: false, result: 'done' },
    { name: 'гл. бухгалтер есть, получатель A, выше', chief: true, author: 'chief', payee: 'admin', above: true, result: 'done' },
    { name: 'гл. бухгалтер есть, получатель B, ниже', chief: true, author: 'chief', payee: 'admin2', above: false, result: 'done' },
    { name: 'гл. бухгалтер есть, получатель B, выше', chief: true, author: 'chief', payee: 'admin2', above: true, result: 'done' },
    { name: 'роль пуста, автор-учредитель получает сам, ниже', chief: false, author: 'admin', payee: 'admin', above: false, result: 'done' },
    { name: 'роль пуста, автор-учредитель получает сам, выше', chief: false, author: 'admin', payee: 'admin', above: true, result: 'founders.err.noSigners' },
    { name: 'роль пуста, автор-учредитель платит другому, ниже', chief: false, author: 'admin', payee: 'admin2', above: false, result: 'founders.err.noSigners' },
    { name: 'роль пуста, автор-учредитель платит другому, выше', chief: false, author: 'admin', payee: 'admin2', above: true, result: 'founders.err.noSigners' },
  ];
  it.each(cells)('$name', async (cell) => {
    if (!cell.chief) await deactivate(w.ctx.chief);
    const amount = cell.above ? await threshold() : (await threshold()) - 1;
    const made = await payout(w.ctx[cell.author], amount, w.ctx[cell.payee].actor.userId);
    if (cell.result !== 'done') {
      expect(made).toMatchObject({ ok: false, error: { code: 'VALIDATION', messageKey: cell.result } });
      expect(await getDb().select().from(moneyDocs).where(eq(moneyDocs.type, 'founder_payout'))).toHaveLength(0);
      return;
    }
    const docId = must(made).docId;
    const payee = w.ctx[cell.payee];
    const other = cell.payee === 'admin' ? w.ctx.admin2 : w.ctx.admin;
    if (cell.author === 'admin') expect(code(await confirm(w.ctx.admin, docId))).toBe('FORBIDDEN'); // автор не подписывает
    if (!cell.above) {
      expect(must(await confirm(other, docId))).toMatchObject({ status: 'done', complete: true });
      return;
    }
    expect(must(await confirm(other, docId))).toMatchObject({ complete: false });
    expect(must(await confirm(payee, docId))).toMatchObject({ status: 'done', complete: true });
  });

  it('единственный активный учредитель — получатель: создание отказывает понятной ошибкой, документа нет', async () => {
    await deactivate(w.ctx.admin2);
    for (const author of [w.ctx.chief, w.ctx.admin]) {
      expect(await payout(author, 1_000_00)).toMatchObject({ ok: false, error: { code: 'VALIDATION', messageKey: 'founders.err.soleFounder' } });
    }
    expect(await getDb().select().from(moneyDocs).where(eq(moneyDocs.type, 'founder_payout'))).toHaveLength(0);
  });

  it('гл. бухгалтеров нет, один учредитель подписывает дважды — отказ (две подписи двух людей)', async () => {
    const made = must(await payout(w.ctx.chief, await threshold(), w.ctx.admin.actor.userId));
    await deactivate(w.ctx.chief);
    must(await confirm(w.ctx.admin2, made.docId));
    expect(code(await confirm(w.ctx.admin2, made.docId))).toBe('FORBIDDEN');
    expect((await getDb().select().from(moneyDocs).where(eq(moneyDocs.id, made.docId)))[0].status).toBe('awaiting_approval');
    expect(await mainCash()).toBe(MAIN);
  });
});
