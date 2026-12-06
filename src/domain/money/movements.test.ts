import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { DomainFailure } from '@/domain/ledger/failure';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import {
  assertPeriodOpen, closePeriod, confirmMoneyDoc, createMoneyDoc, decideClosedEdit, ensurePlace, postMoneyMovements, requestClosedEdit,
  reverseMoneyMovements, transitionMoneyDoc, type MoneyLine,
} from './index';

let w: World;
const T0 = new Date('2026-12-04T07:00:00Z');
const sys = { now: T0 };
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

const src = () => ({ kind: 'doc' as const, id: randomUUID() });
const place = (ref: Parameters<typeof ensurePlace>[1]) => withTx((tx) => ensurePlace(tx, ref, T0));
const post = (lines: MoneyLine[], extra: Partial<Parameters<typeof postMoneyMovements>[2]> = {}) =>
  withTx((tx) => postMoneyMovements(tx, sys, { source: src(), revision: 1, lines, ...extra }));
const balance = async (placeId: Id) => Number((await getDb().execute<{ s: string }>(sql`select coalesce(sum(amount_delta), 0) as s from money_movements where place_id = ${placeId}`)).rows[0].s);
const failure = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { if (e instanceof DomainFailure) return e.error; throw e; } return null; };
const expectRestrict = (promise: Promise<unknown>) => expect(promise).rejects.toMatchObject({ cause: { code: '23001' } });

describe('места', () => {
  it('ensurePlace отдаёт одно место на одну ссылку и разные — на разные', async () => {
    const a = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const b = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const c = await place({ kind: 'point_till', locationId: w.loc.rest2 });
    const main1 = await place({ kind: 'main_cash' });
    expect(b).toBe(a);
    expect(c).not.toBe(a);
    expect(await place({ kind: 'main_cash' })).toBe(main1);
  });

  it('место без обязательной ссылки не создаётся', async () => {
    expect((await failure(() => place({ kind: 'advance' })))?.code).toBe('VALIDATION');
  });
});

describe('запись движений', () => {
  it('отказывает на неверный знак, место, статью и неуравновешенное перемещение', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const main = await place({ kind: 'main_cash' });
    const bank = await place({ kind: 'bank_account', refId: randomUUID() });
    const key = async (lines: MoneyLine[]) => (await failure(() => post(lines)))?.messageKey;
    expect(await key([{ placeId: till, amountDelta: -5, flow: 'revenue_cash' }])).toBe('money.err.flowSign');
    expect(await key([{ placeId: bank, amountDelta: 5, flow: 'revenue_cash' }])).toBe('money.err.flowPlace');
    expect(await key([{ placeId: till, amountDelta: -5, flow: 'expense' }])).toBe('money.err.articleRequired');
    expect(await key([{ placeId: till, amountDelta: -5, flow: 'transfer' }, { placeId: main, amountDelta: 4, flow: 'transfer' }])).toBe('money.err.transferUnbalanced');
    expect(await key([{ placeId: null, amountDelta: -5, flow: 'expense', articleId: randomUUID() }])).toBe('money.err.flowPlace');
    expect(await key([{ placeId: till, amountDelta: 0, flow: 'opening' }])).toBe('money.err.amountInvalid');
  });

  it('перерасход: главная касса и касса менеджера — запрет, счёт — предупреждение, подотчёт и «в пути» — можно', async () => {
    const article = randomUUID();
    const main = await place({ kind: 'main_cash' });
    const manager = await place({ kind: 'manager_cash', userId: w.ctx.cashman.actor.userId });
    const bank = await place({ kind: 'bank_account', refId: randomUUID() });
    const advance = await place({ kind: 'advance', userId: w.ctx.purchaser.actor.userId });
    const terminal = await place({ kind: 'transit_terminal', refId: randomUUID() });
    const spend = (placeId: Id, flow: MoneyLine['flow']) => ({ placeId, amountDelta: -1_000, flow, articleId: article } as MoneyLine);
    expect((await failure(() => post([spend(main, 'expense')])))?.messageKey).toBe('money.err.cashNegative');
    expect((await failure(() => post([spend(manager, 'expense')])))?.messageKey).toBe('money.err.cashNegative');
    const warn = await failure(() => post([spend(bank, 'expense')]));
    expect(warn).toMatchObject({ code: 'VALIDATION', messageKey: 'money.overdraft', meta: { overdraft: [{ placeId: bank, kind: 'bank_account', balance: 0, after: -1_000 }] } });
    await post([spend(bank, 'expense')], { allowOverdraft: true });
    await post([spend(advance, 'expense')]);
    await post([{ placeId: terminal, amountDelta: -50, flow: 'commission' }]);
    expect(await balance(bank)).toBe(-1_000);
    expect(await balance(advance)).toBe(-1_000);
  });

  it('обратные строки обнуляют остаток и ОПиУ и не удваиваются при повторе', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const source = src();
    await withTx((tx) => postMoneyMovements(tx, sys, { source, revision: 1, lines: [{ placeId: till, amountDelta: 90_000, flow: 'revenue_cash', locationId: w.loc.rest1, businessDate: '2026-12-04' }] }));
    expect(await withTx((tx) => reverseMoneyMovements(tx, sys, { source, revision: 1 }))).toBe(1);
    expect(await withTx((tx) => reverseMoneyMovements(tx, sys, { source, revision: 1 }))).toBe(0);
    expect(await balance(till)).toBe(0);
    const rows = await getDb().execute<{ n: string }>(sql`select count(*) as n from money_movements where source_id = ${source.id}`);
    expect(rows.rows[0].n).toBe('2');
  });
});

describe('журнал только на вставку', () => {
  it('движения, события, закрытия периодов нельзя менять и удалять', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    await post([{ placeId: till, amountDelta: 100, flow: 'revenue_cash' }]);
    const doc = await withTx((tx) => createMoneyDoc(tx, w.ctx.chief, { type: 'cash_pickup', amount: 100, fromPlaceId: till, toPlaceId: null, idempotencyKey: randomUUID(), flow: 'expense', articleId: randomUUID() }));
    await withTx((tx) => closePeriod(tx, sys, { kind: 'day', scopeKey: w.loc.rest1, periodKey: '2026-12-03' }));
    const db = getDb();
    await expectRestrict(db.execute(sql`update money_movements set amount_delta = 1`));
    await expectRestrict(db.execute(sql`delete from money_movements`));
    await expectRestrict(db.execute(sql`update money_doc_events set kind = 'x'`));
    await expectRestrict(db.execute(sql`delete from money_doc_events`));
    await expectRestrict(db.execute(sql`update closed_periods set period_key = 'x'`));
    await expectRestrict(db.execute(sql`delete from closed_periods`));
    expect(doc.id).toBeTruthy();
  });

  it('у денежного документа меняются только статус, ревизия +1 и отметки времени', async () => {
    const main = await place({ kind: 'main_cash' });
    const doc = await withTx((tx) => createMoneyDoc(tx, w.ctx.chief, { type: 'founder_payout', amount: 500, fromPlaceId: main, idempotencyKey: randomUUID() }));
    const db = getDb();
    await expectRestrict(db.execute(sql`update money_docs set amount = 1 where id = ${doc.id}`));
    await expectRestrict(db.execute(sql`delete from money_docs where id = ${doc.id}`));
    await expectRestrict(db.execute(sql`update money_docs set current_revision = 3 where id = ${doc.id}`));
    await db.execute(sql`update money_docs set current_revision = 2, status = 'cancelled' where id = ${doc.id}`);
  });
});

describe('денежные документы: автомат статусов', () => {
  it('передача: подтверждает другая сторона, движения пишутся при подтверждении, отказ требует причину', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const manager = await place({ kind: 'manager_cash', userId: w.ctx.cashman.actor.userId });
    await post([{ placeId: till, amountDelta: 400_000, flow: 'revenue_cash' }]);
    const draft = (key: string) => ({ type: 'cash_pickup' as const, status: 'awaiting_counterparty' as const, amount: 300_000, fromPlaceId: till, toPlaceId: manager, idempotencyKey: key });
    const doc = await withTx((tx) => createMoneyDoc(tx, w.ctx.cashman, draft(randomUUID())));
    expect(await balance(manager)).toBe(0);
    expect((await failure(() => withTx((tx) => confirmMoneyDoc(tx, w.ctx.cashman, { docId: doc.id }))))?.messageKey).toBe('money.err.selfConfirm');
    await withTx((tx) => confirmMoneyDoc(tx, w.ctx.rest1, { docId: doc.id }));
    expect(await balance(manager)).toBe(300_000);
    expect(await balance(till)).toBe(100_000);
    expect((await failure(() => withTx((tx) => confirmMoneyDoc(tx, w.ctx.rest1, { docId: doc.id }))))?.messageKey).toBe('money.err.docTransition');
    const other = await withTx((tx) => createMoneyDoc(tx, w.ctx.cashman, draft(randomUUID())));
    expect((await failure(() => withTx((tx) => transitionMoneyDoc(tx, w.ctx.rest1, { docId: other.id, to: 'rejected' }))))?.messageKey).toBe('money.err.reasonShort');
    await withTx((tx) => transitionMoneyDoc(tx, w.ctx.rest1, { docId: other.id, to: 'rejected', reason: 'не сошлось' }));
    expect(await balance(manager)).toBe(300_000);
  });

  it('отмена выполненного документа возвращает остатки; повтор ключа даёт тот же документ, чужой автор — CONFLICT', async () => {
    const main = await place({ kind: 'main_cash' });
    await post([{ placeId: main, amountDelta: 1_000, flow: 'opening' }]);
    const key = randomUUID();
    const make = (ctx: Ctx) => withTx((tx) => createMoneyDoc(tx, ctx, { type: 'founder_payout', amount: 400, fromPlaceId: main, idempotencyKey: key }));
    const doc = await make(w.ctx.chief);
    expect(await make(w.ctx.chief)).toMatchObject({ id: doc.id, replayed: true });
    expect((await failure(() => make(w.ctx.admin)))?.code).toBe('CONFLICT');
    await withTx((tx) => transitionMoneyDoc(tx, w.ctx.admin, { docId: doc.id, to: 'done' }));
    expect(await balance(main)).toBe(600);
    await withTx((tx) => transitionMoneyDoc(tx, w.ctx.admin, { docId: doc.id, to: 'cancelled', reason: 'ошибка ввода' }));
    expect(await balance(main)).toBe(1_000);
    expect((await failure(() => withTx((tx) => transitionMoneyDoc(tx, w.ctx.admin, { docId: doc.id, to: 'done' }))))?.messageKey).toBe('money.err.docTransition');
  });
});

describe('закрытые периоды', () => {
  const day = (loc: Id) => ({ kind: 'day' as const, scopeKey: loc, periodKey: '2026-12-03' });
  const lineAt = (placeId: Id, loc: Id, date: string): MoneyLine => ({ placeId, amountDelta: 10_000, flow: 'revenue_cash', locationId: loc, businessDate: date });

  it('закрытый день не принимает записей задним числом (CONFLICT), открытый и чужой — принимает', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    await withTx((tx) => closePeriod(tx, sys, day(w.loc.rest1)));
    const refused = await failure(() => post([lineAt(till, w.loc.rest1, '2026-12-03')]));
    expect(refused).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.periodClosed' });
    await post([lineAt(till, w.loc.rest1, '2026-12-04')]);
    const till2 = await place({ kind: 'point_till', locationId: w.loc.rest2 });
    await post([lineAt(till2, w.loc.rest2, '2026-12-03')]);
    expect((await failure(() => withTx((tx) => assertPeriodOpen(tx, 'day', w.loc.rest1, '2026-12-03'))))?.code).toBe('CONFLICT');
  });

  it('закрытие периода повторно — тот же период без новой записи', async () => {
    const first = await withTx((tx) => closePeriod(tx, sys, day(w.loc.rest1)));
    const again = await withTx((tx) => closePeriod(tx, sys, day(w.loc.rest1)));
    expect(again).toEqual({ id: first.id, replayed: true });
  });

  it('правка закрытого — только по разрешению учредителя, на тот же период и одного источника', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    await withTx((tx) => closePeriod(tx, sys, day(w.loc.rest1)));
    const requestId = randomUUID();
    const ask = await requestClosedEdit(w.ctx.chief, { idempotencyKey: requestId, ...day(w.loc.rest1), reason: 'ошибка в Z-отчёте' });
    expect(ask.ok && ask.data.state.next).toBe('approve');
    const line = lineAt(till, w.loc.rest1, '2026-12-03');
    expect((await failure(() => post([line], { closedEditId: requestId })))?.messageKey).toBe('money.err.closedEditNotApproved');
    expect((await decideClosedEdit(w.ctx.chief, { requestId, decision: 'approved' })).ok).toBe(false); // гл. бухгалтер разрешать не может
    const decided = await decideClosedEdit(w.ctx.admin, { requestId, decision: 'approved' });
    expect(decided.ok && decided.data.state.complete).toBe(true);
    const source = src();
    await withTx((tx) => postMoneyMovements(tx, sys, { source, revision: 1, lines: [line], closedEditId: requestId }));
    await withTx((tx) => postMoneyMovements(tx, sys, { source, revision: 2, lines: [line], closedEditId: requestId })); // тот же источник — можно
    expect((await failure(() => post([line], { closedEditId: requestId })))?.messageKey).toBe('money.err.closedEditUsed');
    const otherDay = await requestClosedEdit(w.ctx.admin, { idempotencyKey: randomUUID(), ...day(w.loc.rest1), periodKey: '2026-12-03', reason: 'сама' });
    expect(otherDay.ok && otherDay.data.state.complete).toBe(true); // учредитель правит сам
    expect((await requestClosedEdit(w.ctx.rest2, { idempotencyKey: randomUUID(), ...day(w.loc.rest1), reason: 'чужая точка' })).ok).toBe(false);
  });

  it('разрешение другого вида с теми же ключами (точка, дата) правку закрытого дня не открывает — CONFLICT money.err.closedEditOtherPeriod', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    await withTx((tx) => closePeriod(tx, sys, day(w.loc.rest1)));
    const sameKeys = { ...day(w.loc.rest1), kind: 'timesheet_month' as const };
    await withTx((tx) => closePeriod(tx, sys, sameKeys));
    const requestId = randomUUID();
    const own = await requestClosedEdit(w.ctx.admin, { idempotencyKey: requestId, ...sameKeys, reason: 'табель' });
    expect(own.ok && own.data.state.complete).toBe(true);
    const refused = await failure(() => post([lineAt(till, w.loc.rest1, '2026-12-03')], { closedEditId: requestId }));
    expect(refused).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.closedEditOtherPeriod' });
  });
});
