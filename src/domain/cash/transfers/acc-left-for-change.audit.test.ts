// Аудит 2026-12 (вторая проверка, ref-cash): воспроизведение ACC-1 — «оставлено на размен» при снятии кассы.
// Экран просит пересчитать всю кассу точки («Насчитано», сверка с книгой) и отдельно назвать, сколько оставлено на размен.
// Тест утверждает правильное: менеджер уносит «насчитано − оставлено», в кассе точки по книге остаётся размен.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { postOpeningBalance, transitionMoneyDoc } from '@/domain/money';
import { withTx } from '@/domain/platform';
import { listMyTasks } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { openShift } from '../shift';
import { confirmCashTransfer, createCashHandover, createCashPickup, getTransferAct } from './index';

let w: World;
const NOW = new Date('2026-12-05T08:00:00Z');
const TILL = 8_320_000; // 83 200 ₽ в кассе точки по книге и по пересчёту
const CHANGE = 500_000; // 5 000 ₽ оставлено на размен
const key = () => randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};
const rows = async <T>(query: ReturnType<typeof sql>): Promise<T[]> => (await getDb().execute(query)).rows as T[];
const bookOf = async (kind: string): Promise<number> =>
  Number((await rows<{ bal: string }>(sql`select coalesce(sum(m.amount_delta), 0)::bigint as bal from money_places p
    left join money_movements m on m.place_id = p.id where p.kind = ${kind}`))[0].bal);
const outcome = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : `${r.error?.code} ${r.error?.messageKey}`);
const discrepancies = async (): Promise<number[]> =>
  (await rows<{ amount: string }>(sql`select data->>'amount' as amount from alerts where type = 'cash_discrepancy' order by created_at`)).map((r) => Number(r.amount));
const pickedOf = async (docId: string): Promise<number> =>
  Number((await rows<{ amount: string }>(sql`select amount from money_docs where id = ${docId}::uuid`))[0].amount);

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: TILL }));
});

describe('ACC-1: снятие кассы с «оставлено на размен»', () => {
  it('контроль: без размена снятие забирает всю насчитанную кассу', async () => {
    // Act
    const pickup = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: TILL }));
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.docId }));

    // Assert
    expect({ diff: pickup.diff, picked: await pickedOf(pickup.docId), till: await bookOf('point_till'), manager: await bookOf('manager_cash') })
      .toEqual({ diff: 0, picked: TILL, till: 0, manager: TILL });
  });

  it('насчитано 83 200 ₽, оставлено на размен 5 000 ₽ — снято 78 200 ₽, в кассе точки осталось 5 000 ₽', async () => {
    // Act: то же, что отправляет форма снятия (`PickupForm` → `pickupAction`)
    const pickup = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: TILL, leftForChange: CHANGE }));
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.docId }));

    // Assert: пересчёт сошёлся с книгой, унесено «насчитано − размен», размен остался в кассе точки
    expect({ diff: pickup.diff, picked: await pickedOf(pickup.docId), till: await bookOf('point_till'), manager: await bookOf('manager_cash') })
      .toEqual({ diff: 0, picked: TILL - CHANGE, till: CHANGE, manager: TILL - CHANGE });
  });

  it('следствие: следующая смена открывается с разменом в кассе без расхождения', async () => {
    // Arrange
    const pickup = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: TILL, leftForChange: CHANGE }));
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.docId }));
    w.setNow(new Date('2026-12-06T04:00:00Z'));

    // Act: управляющий пересчитал кассу на открытии — в ней лежит оставленный размен
    const opened = must(await openShift(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, kind: 'single', openedCount: CHANGE }));

    // Assert
    const gaps = await rows<{ n: string }>(sql`select count(*)::int as n from alerts where type = 'shift_gap'`);
    expect({ handedOver: opened.handedOver, diff: opened.diff, shiftGapAlerts: Number(gaps[0].n) }).toEqual({ handedOver: CHANGE, diff: 0, shiftGapAlerts: 0 });
  });

  it('пересчёт сверяется со всей кассой: размен ложного расхождения не даёт, настоящее остаётся «насчитано − книга»', async () => {
    // Act 1: касса сошлась с книгой, оставлен размен
    const exact = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: TILL, leftForChange: CHANGE }));
    must(await confirmCashTransfer(w.ctx.rest1, { docId: exact.docId }));
    const afterExact = await discrepancies();

    // Act 2: в кассе по книге остался размен 5 000 ₽, насчитано на 200 ₽ меньше, на размен оставлена 1 000 ₽
    const short = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: CHANGE - 20_000, leftForChange: 100_000 }));
    must(await confirmCashTransfer(w.ctx.rest1, { docId: short.docId }));

    // Assert: тревога только о настоящих 200 ₽; снято «насчитано − размен»
    expect({ afterExact, expected: short.expected, diff: short.diff, picked: await pickedOf(short.docId), alerts: await discrepancies() })
      .toEqual({ afterExact: [], expected: CHANGE, diff: -20_000, picked: CHANGE - 20_000 - 100_000, alerts: [20_000] });
  });

  it('акт и задача управляющего показывают снятую сумму; на руках, в пути и в главную кассу идёт она же', async () => {
    // Arrange
    const pickup = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: TILL, leftForChange: CHANGE }));

    // Act: вторая сторона смотрит задачу и акт, подтверждает; менеджер сдаёт в главную кассу
    const task = (must(await listMyTasks(w.ctx.rest1)) as { items: { id: string; titleValues?: Record<string, string | number> }[] }).items.find((t) => t.id === `money.confirm:${pickup.docId}`);
    const act = must(await getTransferAct(w.ctx.rest1, { docId: pickup.docId }));
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.docId }));
    const tooMuch = await createCashHandover(w.ctx.cashman, { idempotencyKey: key(), amount: TILL });
    const handover = must(await createCashHandover(w.ctx.cashman, { idempotencyKey: key(), amount: TILL - CHANGE }));
    const handoverAct = must(await getTransferAct(w.ctx.cashman, { docId: handover.docId }));
    must(await confirmCashTransfer(w.ctx.chief, { docId: handover.docId, countedByReceiver: TILL - CHANGE }));

    // Assert
    expect({ taskAmount: String(task?.titleValues?.amount).replace(/\D/g, ''), act: { amount: act.amount, counted: act.countedBySender, change: act.leftForChange },
      tooMuch: outcome(tooMuch), pickedByPoints: handoverAct.perLocation.map((p) => p.amount),
      till: await bookOf('point_till'), manager: await bookOf('manager_cash'), main: await bookOf('main_cash') })
      .toEqual({ taskAmount: '78200', act: { amount: TILL - CHANGE, counted: TILL, change: CHANGE }, tooMuch: 'VALIDATION transfers.err.overHand',
        pickedByPoints: [TILL - CHANGE], till: CHANGE, manager: 0, main: TILL - CHANGE });
  });

  it('на размен оставлено не меньше насчитанного — отказ: снимать нечего, документа нет', async () => {
    const all = await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: TILL, leftForChange: TILL });
    const more = await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: TILL, leftForChange: TILL + 1 });

    expect({ all: outcome(all), more: outcome(more), docs: (await rows(sql`select 1 from money_docs where type = 'cash_pickup'`)).length })
      .toEqual({ all: 'VALIDATION transfers.err.changeOverCounted', more: 'VALIDATION transfers.err.changeOverCounted', docs: 0 });
  });

  it('отмена подтверждённого снятия разворачивает ровно записанное: размен из кассы точки не уходит и не удваивается', async () => {
    // Arrange
    const pickup = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: TILL, leftForChange: CHANGE }));
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.docId }));

    // Act: общий путь отмены денежного документа (своей команды отмены у снятия нет)
    await withTx(async (tx) => ({ ok: true as const, data: await transitionMoneyDoc(tx, w.ctx.admin, { docId: pickup.docId, to: 'cancelled', reason: 'снятие записано по ошибке' }) }));

    // Assert
    expect({ till: await bookOf('point_till'), manager: await bookOf('manager_cash') }).toEqual({ till: TILL, manager: 0 });
  });
});
