// Инварианты ядра денег, найденные ревью: утверждения у документа, получатель выплаты, двойное обращение, повтор источника,
// пропуск закрытого дня, одно разрешение — один источник, неизменность мест, гонка шагов. Гонки — две параллельные транзакции.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { users } from '@/db/schema';
import { DomainFailure } from '@/domain/ledger/failure';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import {
  closePeriod, createMoneyDoc, decideClosedEdit, ensurePlace, postMoneyMovements, recordApproval, requestClosedEdit, requireApproval,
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

const place = (ref: Parameters<typeof ensurePlace>[1]) => withTx((tx) => ensurePlace(tx, ref, T0));
const settle = <T>(p: Promise<T>) => p.then((value) => ({ value, error: null as DomainFailure | null }), (e: unknown) => {
  if (e instanceof DomainFailure) return { value: null, error: e };
  throw e;
});
const failure = async (fn: () => Promise<unknown>) => (await settle(fn())).error?.error ?? null;
const rowsOf = async (sourceId: Id) => Number((await getDb().execute<{ n: string }>(sql`select count(*) as n from money_movements where source_id = ${sourceId}`)).rows[0].n);
/** Транзакция, которая держит работу открытой: вторая стартует внутри неё и видит ещё не сохранённое состояние (настоящая гонка). */
const HOLD_MS = 300;
const START_GAP_MS = 80;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const racing = async <T>(first: (tx: Parameters<Parameters<typeof withTx>[0]>[0]) => Promise<T>, second: (tx: Parameters<Parameters<typeof withTx>[0]>[0]) => Promise<T>) => {
  const a = settle(withTx(async (tx) => { const r = await first(tx); await pause(HOLD_MS); return r; }));
  await pause(START_GAP_MS);
  const b = settle(withTx(second));
  return Promise.all([a, b]);
};
const deactivate = (ctx: Ctx) => getDb().update(users).set({ isActive: false }).where(eq(users.id, ctx.actor.userId));

describe('документ и утверждения', () => {
  async function payoutDoc(approved: boolean | 'rejected') {
    const main = await place({ kind: 'main_cash' });
    const doc = await withTx((tx) => createMoneyDoc(tx, w.ctx.chief, { type: 'founder_payout', status: 'awaiting_approval', amount: 500, fromPlaceId: main, idempotencyKey: randomUUID() }));
    await withTx((tx) => requireApproval(tx, w.ctx.chief, { subject: 'founder_payout', subjectId: doc.id, amount: 500, founderMin: 1_000 }));
    if (approved === 'rejected') await withTx((tx) => recordApproval(tx, w.ctx.admin, { subject: 'founder_payout', subjectId: doc.id, step: 'approve', decision: 'rejected' }));
    if (approved === true) await withTx((tx) => recordApproval(tx, w.ctx.admin, { subject: 'founder_payout', subjectId: doc.id, step: 'approve', decision: 'approved' }));
    return doc.id;
  }
  const go = (docId: Id, to: 'approved' | 'done') => withTx((tx) => transitionMoneyDoc(tx, w.ctx.admin, { docId, to }));

  it('в approved документ с недоделанным или отклонённым утверждением не идёт, с завершённым — идёт', async () => {
    expect(await failure(async () => go(await payoutDoc(false), 'approved'))).toMatchObject({ code: 'CONFLICT', messageKey: 'money.err.approvalIncomplete' });
    expect(await failure(async () => go(await payoutDoc('rejected'), 'approved'))).toMatchObject({ messageKey: 'money.err.approvalIncomplete' });
    expect((await go(await payoutDoc(true), 'approved')).status).toBe('approved');
  });
});

describe('получатель выплаты берётся из данных предложения и документа', () => {
  const step = (ctx: Ctx, id: Id) => withTx((tx) => recordApproval(tx, ctx, { subject: 'founder_payout', subjectId: id, step: 'approve', decision: 'approved' }));

  it('единственный учредитель-получатель не проходит шаг по своей выплате, аргумент payeeUserId не нужен (данные предложения)', async () => {
    await deactivate(w.ctx.chief);
    await deactivate(w.ctx.admin2);
    const id = randomUUID();
    await withTx((tx) => requireApproval(tx, w.ctx.admin, { subject: 'founder_payout', subjectId: id, amount: 500, founderMin: 1_000, data: { payeeUserId: w.ctx.admin.actor.userId } }));
    expect(await failure(() => step(w.ctx.admin, id))).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('то же по документу: получатель — counterpartyUserId документа выплаты', async () => {
    const main = await place({ kind: 'main_cash' });
    const doc = await withTx((tx) => createMoneyDoc(tx, w.ctx.chief, { type: 'founder_payout', status: 'awaiting_approval', amount: 500, fromPlaceId: main,
      counterpartyUserId: w.ctx.admin.actor.userId, idempotencyKey: randomUUID() }));
    await withTx((tx) => requireApproval(tx, w.ctx.chief, { subject: 'founder_payout', subjectId: doc.id, amount: 500, founderMin: 1_000 }));
    expect(await failure(() => step(w.ctx.admin, doc.id))).toMatchObject({ code: 'FORBIDDEN' });
    expect((await step(w.ctx.admin2, doc.id)).complete).toBe(true);
  });
});

describe('единственный учредитель и документ с контрагентом', () => {
  async function advanceDoc(counterparty: Ctx, author: Ctx) {
    const main = await place({ kind: 'main_cash' });
    const advance = await place({ kind: 'advance', userId: w.ctx.purchaser.actor.userId });
    const doc = await withTx((tx) => createMoneyDoc(tx, author, { type: 'advance_issue', status: 'awaiting_approval', amount: 500, fromPlaceId: main, toPlaceId: advance,
      counterpartyUserId: counterparty.actor.userId, idempotencyKey: randomUUID() }));
    await withTx((tx) => requireApproval(tx, author, { subject: 'advance_issue', subjectId: doc.id, amount: 5_000, founderMin: 1_000 }));
    return doc.id;
  }
  const step = (ctx: Ctx, id: Id, s: 'check' | 'approve') => withTx((tx) => recordApproval(tx, ctx, { subject: 'advance_issue', subjectId: id, step: s, decision: 'approved' }));
  beforeEach(async () => { await deactivate(w.ctx.chief); await deactivate(w.ctx.admin2); });

  it('получатель — закупщик: единственный учредитель проходит оба шага с отметкой «роль пустует»', async () => {
    const id = await advanceDoc(w.ctx.purchaser, w.ctx.admin);
    await step(w.ctx.admin, id, 'check');
    expect(await step(w.ctx.admin, id, 'approve')).toMatchObject({ complete: true, roleVacant: true });
  });

  it('получатель — сам учредитель: тупик noOwnStep остаётся', async () => {
    const id = await advanceDoc(w.ctx.admin, w.ctx.admin);
    expect(await failure(() => step(w.ctx.admin, id, 'check'))).toMatchObject({ code: 'FORBIDDEN', messageKey: 'money.err.noOwnStep' });
  });

  it('закупщик-получатель шага не проходит', async () => {
    const id = await advanceDoc(w.ctx.purchaser, w.ctx.admin);
    expect(await failure(() => step(w.ctx.purchaser, id, 'check'))).toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('обращение и повтор источника', () => {
  const lines = (till: Id): MoneyLine[] => [{ placeId: till, amountDelta: 700, flow: 'revenue_cash' }];

  it('два параллельных обращения одной ревизии дают ровно один набор обратных строк', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const source = { kind: 'doc' as const, id: randomUUID() };
    await withTx((tx) => postMoneyMovements(tx, sys, { source, revision: 1, lines: lines(till) }));
    const run = (tx: Parameters<Parameters<typeof withTx>[0]>[0]) => reverseMoneyMovements(tx, sys, { source, revision: 1 });
    const [a, b] = await racing(run, run);
    expect([a.value, b.value].sort()).toEqual([0, 1]);
    expect(await rowsOf(source.id)).toBe(2);
  });

  it('база отклоняет второе обращение той же строки', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const source = { kind: 'doc' as const, id: randomUUID() };
    await withTx((tx) => postMoneyMovements(tx, sys, { source, revision: 1, lines: lines(till) }));
    await withTx((tx) => reverseMoneyMovements(tx, sys, { source, revision: 1 }));
    const [orig] = (await getDb().execute<{ id: number }>(sql`select id from money_movements where source_id = ${source.id} and reverses_id is null`)).rows;
    await expect(getDb().execute(sql`insert into money_movements (source_kind, source_id, revision, place_id, amount_delta, flow, reverses_id, at)
      values ('doc', ${source.id}, 1, ${till}, -700, 'revenue_cash', ${orig.id}, ${T0.toISOString()})`)).rejects.toMatchObject({ cause: { code: '23505' } });
  });

  it.each(['shift', 'bank_line', 'payout'] as const)('повтор источника %s с той же ревизией не пишет второй раз: ни строки, ни изменения остатка', async (kind) => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const source = { kind, id: randomUUID() };
    const post = () => withTx((tx) => postMoneyMovements(tx, sys, { source, revision: 1, lines: lines(till) }));
    await post();
    await post();
    const [sum] = (await getDb().execute<{ s: string }>(sql`select sum(amount_delta) as s from money_movements where place_id = ${till}`)).rows;
    expect(Number(sum.s)).toBe(700);
    expect(await rowsOf(source.id)).toBe(1);
  });

  it.each(['shift', 'bank_line', 'payout'] as const)('повтор источника %s с той же ревизией не пишет строк, параллельный — тоже', async (kind) => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const source = { kind, id: randomUUID() };
    const post = (revision: number) => withTx((tx) => postMoneyMovements(tx, sys, { source, revision, lines: lines(till) }));
    await post(1);
    await post(1);
    expect(await rowsOf(source.id)).toBe(1);
    const run = (tx: Parameters<Parameters<typeof withTx>[0]>[0]) => postMoneyMovements(tx, sys, { source, revision: 2, lines: lines(till) });
    const results = await racing(run, run);
    expect(results.every((r) => r.error === null)).toBe(true);
    expect(await rowsOf(source.id)).toBe(2);
  });
});

describe('закрытый день и разрешение на правку', () => {
  it('строка с точкой без даты учёта — VALIDATION, а не пропуск проверки', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const bad = await failure(() => withTx((tx) => postMoneyMovements(tx, sys, { source: { kind: 'shift', id: randomUUID() }, revision: 1,
      lines: [{ placeId: till, amountDelta: 100, flow: 'revenue_cash', locationId: w.loc.rest1 }] })));
    expect(bad).toMatchObject({ code: 'VALIDATION', messageKey: 'money.err.businessDateRequired' });
  });

  it('одно разрешение держит одного источника и при параллельных вызовах', async () => {
    const till = await place({ kind: 'point_till', locationId: w.loc.rest1 });
    const day = { kind: 'day' as const, scopeKey: w.loc.rest1, periodKey: '2026-12-03' };
    await withTx((tx) => closePeriod(tx, sys, day));
    const requestId = randomUUID();
    await requestClosedEdit(w.ctx.chief, { idempotencyKey: requestId, ...day, reason: 'ошибка в Z-отчёте' });
    await decideClosedEdit(w.ctx.admin, { requestId, decision: 'approved' });
    const line: MoneyLine = { placeId: till, amountDelta: 100, flow: 'revenue_cash', locationId: w.loc.rest1, businessDate: '2026-12-03' };
    // места разные, чтобы замок места не сериализовал гонку за нас: сериализовать её должен замок разрешения
    const till2 = await place({ kind: 'point_till', locationId: w.loc.rest2 });
    const run = (placeId: Id) => (tx: Parameters<Parameters<typeof withTx>[0]>[0]) =>
      postMoneyMovements(tx, sys, { source: { kind: 'shift', id: randomUUID() }, revision: 1, lines: [{ ...line, placeId }], closedEditId: requestId });
    const results = await racing(run(till), run(till2));
    expect(results.filter((r) => r.error === null)).toHaveLength(1);
    expect(results.find((r) => r.error)?.error?.error.messageKey).toBe('money.err.closedEditUsed');
  });
});

describe('места и шаги', () => {
  it('место после вставки не меняется и не удаляется', async () => {
    const bank = await place({ kind: 'bank_account', refId: randomUUID(), legalEntityId: randomUUID() });
    await expect(getDb().execute(sql`update money_places set legal_entity_id = ${randomUUID()} where id = ${bank}`)).rejects.toMatchObject({ cause: { code: '23001' } });
    await expect(getDb().execute(sql`delete from money_places where id = ${bank}`)).rejects.toMatchObject({ cause: { code: '23001' } });
  });

  it('гонка двух шагов одного утверждения: один проходит, второй получает CONFLICT, а не исключение', async () => {
    const id = randomUUID();
    await withTx((tx) => requireApproval(tx, w.ctx.purchaser, { subject: 'payment_request', subjectId: id, amount: 100, founderMin: 1_000 }));
    const run = (ctx: Ctx) => (tx: Parameters<Parameters<typeof withTx>[0]>[0]) => recordApproval(tx, ctx, { subject: 'payment_request', subjectId: id, step: 'check', decision: 'approved' });
    const results = await racing(run(w.ctx.chief), run(w.ctx.admin));
    expect(results.filter((r) => r.error === null)).toHaveLength(1);
    expect(results.find((r) => r.error)?.error?.error.code).toBe('CONFLICT');
  });
});
