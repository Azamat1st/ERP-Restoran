// Аудит 2026-12 (money): воспроизведения MONEY-1, MONEY-5, MONEY-6, MONEY-11. Тесты утверждают ПРАВИЛЬНОЕ поведение и сейчас красные.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { closeBankWeek } from '@/domain/bank';
import { decideClosedEdit, postOpeningBalance, requestClosedEdit } from '@/domain/money';
import { paySupplierFromMainCash } from '@/domain/payables';
import type { Ctx } from '@/domain/platform/types';
import { countMyTasks, listMyTasks } from '@/domain/reports';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE, REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { confirmCashTransfer, countShiftClose, createCashHandover, createCashPickup, decideShortage, decideTransferShortage, openShift, submitShift, submitShiftWithPhotos, type ShiftLineInput } from './index';
import { requestReportEdit, reviseReport } from './control';
import { decideMainCashIssue } from './transfers';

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
const at = (iso: string) => w.setNow(new Date(iso));
const WEEK = '2026-11-30';

async function shift(ctx: Ctx, opened: number, closing: number, lines: ShiftLineInput[], opts: { during?: () => Promise<void>; diffComment?: string } = {}) {
  const o = must(await openShift(ctx, { idempotencyKey: key(), locationId: w.loc.rest1, kind: 'single', openedCount: opened })) as { shiftId: string; reportId: string };
  if (opts.during) await opts.during();
  must(await countShiftClose(ctx, { shiftId: o.shiftId, closingCount: closing, lines, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
  const done = must(await submitShift(ctx, { shiftId: o.shiftId, submitKey: key(), lines, diffComment: opts.diffComment })) as { diff: number; shortageId: string | null };
  return { ...o, done };
}

/** Закрытие недели банка как в жизни: бухгалтеры по ИП — свои ИП, главный бухгалтер — окончательно (оно же закрывает отчёты дня). */
async function closeWeek() {
  must(await closeBankWeek(w.ctx.ipacc, { weekStart: WEEK }));
  must(await closeBankWeek(w.ctx.ipacc2, { weekStart: WEEK }));
  must(await closeBankWeek(w.ctx.chief, { weekStart: WEEK }));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  at('2026-12-01T04:00:00Z');
});

describe('MONEY-1: менеджер кассы снял деньги при открытой смене', () => {
  const pickUp = async (counted: number) => {
    const pickup = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted })) as { docId: string };
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.docId }));
  };
  const alertTypes = async () => (await rows<{ type: string }>(sql`select type from alerts order by type`)).map((a) => a.type);

  it('честная касса не даёт недостачи, а остаток кассы по журналу равен деньгам в ящике', async () => {
    // Arrange: вчера в кассе осталось 1 000 ₽
    await shift(w.ctx.rest1, 0, 100_000, [{ kind: 'revenue_cash', amount: 100_000 }]);
    at('2026-12-02T04:00:00Z');

    // Act: смена приняла 1 000 ₽, днём менеджер кассы забрал их, выручка дня 700 ₽ — вечером в ящике 700 ₽
    const day2 = await shift(w.ctx.rest1, 100_000, 70_000, [{ kind: 'revenue_cash', amount: 70_000 }], {
      diffComment: 'недостачи нет: кассу забрал менеджер',
      during: async () => {
        at('2026-12-02T08:00:00Z');
        await pickUp(100_000);
        at('2026-12-02T16:00:00Z');
      },
    });

    // Assert: ожидаемый остаток смены учитывает снятие менеджером в эту смену (round-2 spec.md:1116–1118)
    expect({ diff: day2.done.diff, shortage: day2.done.shortageId === null ? 'нет' : 'заведена', till: await bookOf('point_till'), alerts: await alertTypes() })
      .toEqual({ diff: 0, shortage: 'нет', till: 70_000, alerts: [] });
  });

  it('исправление смены, в которую было снятие, недостачу не заводит', async () => {
    // Arrange: смена приняла 1 000 ₽, менеджер кассы забрал их, выручка 700 ₽, в ящике 700 ₽ — сдана без разницы
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: 100_000 }));
    const day = await shift(w.ctx.rest1, 100_000, 70_000, [{ kind: 'revenue_cash', amount: 70_000 }], { during: () => pickUp(100_000) });
    const [{ id: terminalId }] = await rows<{ id: string }>(sql`select id from card_terminals where location_id = ${w.loc.rest1}`);

    // Act: забыли выручку по карте
    const revised = await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId: day.shiftId, reason: 'забыли выручку по карте',
      lines: [{ kind: 'revenue_cash', amount: 70_000 }, { kind: 'revenue_card', terminalId, amount: 5_000 }] });

    expect({ revised: outcome(revised), diff: revised.ok ? revised.data.diff : null, till: await bookOf('point_till') }).toEqual({ revised: 'OK', diff: 0, till: 70_000 });
  });

  it('снятие между сменами в ожидаемый остаток следующей смены не входит', async () => {
    // Arrange: вчера в кассе осталось 1 000 ₽, утром до открытия смены менеджер кассы забрал 400 ₽
    await shift(w.ctx.rest1, 0, 100_000, [{ kind: 'revenue_cash', amount: 100_000 }]);
    at('2026-12-02T03:00:00Z');
    await pickUp(40_000);
    at('2026-12-02T04:00:00Z');

    // Act: смена приняла 600 ₽, выручка 700 ₽, в ящике 1 300 ₽
    const day2 = await shift(w.ctx.rest1, 60_000, 130_000, [{ kind: 'revenue_cash', amount: 70_000 }]);

    expect({ diff: day2.done.diff, till: await bookOf('point_till') }).toEqual({ diff: 0, till: 130_000 });
  });

  it('смена пересчитана без сети вечером, снятие наутро до её отправки — в ожидаемый остаток не входит', async () => {
    // Arrange: смена открыта при сети; пересчёт закрытия и сдача остались в очереди телефона (вечер, 700 ₽ в ящике)
    const lines: ShiftLineInput[] = [{ kind: 'revenue_cash', amount: 70_000 }];
    const opened = must(await openShift(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, kind: 'single', openedCount: 0 })) as { shiftId: string };
    const countedOnPhoneAt = '2026-12-01T16:00:00.000Z';
    at('2026-12-02T02:30:00Z');
    await pickUp(70_000);

    // Act: очередь дошла до сервера после снятия
    at('2026-12-02T03:00:00Z');
    const done = must(await submitShiftWithPhotos(w.ctx.rest1, { photos: [], payload: { shiftId: opened.shiftId, submitKey: key(), lines, clientSubmittedAt: countedOnPhoneAt,
      close: { closingCount: 70_000, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } } } })) as { diff: number };

    // Assert: вечером в ящике было ровно 700 ₽ — излишка нет; после снятия касса по журналу пуста
    expect({ diff: done.diff, till: await bookOf('point_till') }).toEqual({ diff: 0, till: 0 });
  });
});

describe('MONEY-5: решение по недостаче после закрытия недели', () => {
  it('недостачу смены после закрытия недели списывают по разрешению учредителя', async () => {
    const [{ id: terminalId }] = await rows<{ id: string }>(sql`select id from card_terminals where location_id = ${w.loc.rest1}`);
    const day = await shift(w.ctx.rest1, 0, 50_000, [{ kind: 'revenue_cash', amount: 100_000 }], { diffComment: 'не хватает 500' });
    expect((await rows<{ status: string }>(sql`select status from cash_shortages`))[0]).toEqual({ status: 'pending' });
    at('2026-12-08T04:00:00Z');
    await closeWeek();

    // без разрешения закрытая неделя списание не принимает; просьба, которую учредитель ещё не разрешил, — тоже
    const refused = await decideShortage(w.ctx.chief, { shiftId: day.shiftId, decision: 'write_off' });
    const asked = must(await requestReportEdit(w.ctx.chief, { idempotencyKey: key(), reportId: day.reportId, reason: 'недостача не решена до закрытия недели' })) as { requestId: string };
    const early = await decideShortage(w.ctx.chief, { shiftId: day.shiftId, decision: 'write_off', closedEditId: asked.requestId });

    // Act: учредитель разрешил — «Списать» идёт с его разрешением
    must(await decideClosedEdit(w.ctx.admin, { requestId: asked.requestId, decision: 'approved' }));
    const decided = await decideShortage(w.ctx.chief, { shiftId: day.shiftId, decision: 'write_off', closedEditId: asked.requestId });

    // Assert: расход «Недостача кассы» записан днём отчёта под этим разрешением, недостача решена
    const expense = await rows<{ amount: string; day: string; permit: string | null }>(sql`
      select amount_delta::bigint as amount, business_date::text as day, closed_edit_id as permit from money_movements where flow = 'shortage_write_off'`);
    expect({ refused: outcome(refused), early: outcome(early), decided: outcome(decided), shortage: (await rows<{ status: string }>(sql`select status from cash_shortages`))[0].status,
      expense: expense.map((e) => ({ ...e, amount: Number(e.amount) })) })
      .toEqual({ refused: 'CONFLICT money.err.periodClosed', early: 'CONFLICT money.err.closedEditNotApproved', decided: 'OK', shortage: 'write_off',
        expense: [{ amount: -50_000, day: '2026-12-01', permit: asked.requestId }] });

    // разрешение потрачено списанием: править отчёт по нему же нельзя
    const reuse = await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId: day.shiftId, reason: 'забыли выручку по карте', closedEditId: asked.requestId,
      lines: [{ kind: 'revenue_cash', amount: 100_000 }, { kind: 'revenue_card', terminalId, amount: 5_000 }] });
    expect(outcome(reuse)).toBe('CONFLICT money.err.closedEditUsed');
  });

  it('недостачу по акту приёма в главную кассу после закрытия недели списывают по разрешению учредителя на эту неделю', async () => {
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: 100_000 }));
    const pickup = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: key(), locationId: w.loc.rest1, counted: 100_000 })) as { docId: string };
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.docId }));
    const handover = must(await createCashHandover(w.ctx.cashman, { idempotencyKey: key(), amount: 100_000 })) as { docId: string };
    expect(must(await confirmCashTransfer(w.ctx.chief, { docId: handover.docId, countedByReceiver: 90_000 }))).toMatchObject({ shortage: 10_000 });
    at('2026-12-08T04:00:00Z');
    await closeWeek();
    const [{ id: transferId }] = await rows<{ id: string }>(sql`select id from cash_transfers where kind = 'handover'`);

    // у строки списания нет точки — разрешение нужно на неделю банка; решает только учредитель, его просьба разрешена сразу.
    // Команда разрешения пока не принимает: на экране главной кассы негде указать причину (вопрос пользователю) — тест остаётся красным.
    const permit = must(await requestClosedEdit(w.ctx.admin, { idempotencyKey: key(), kind: 'bank_week', scopeKey: 'all', periodKey: WEEK,
      reason: 'недостача по акту не решена до закрытия недели' })) as { requestId: string };
    const decided = await decideTransferShortage(w.ctx.admin, { transferId, decision: 'write_off', closedEditId: permit.requestId } as Parameters<typeof decideTransferShortage>[1]);

    // в главной кассе пересчитано 900 ₽, по журналу после списания должно стать столько же
    expect({ decided: outcome(decided), mainCash: await bookOf('main_cash') }).toEqual({ decided: 'OK', mainCash: 90_000 });
  });
});

describe('MONEY-6: закрытый отчёт дня после первой правки по разрешению', () => {
  it('вторую ошибку в том же отчёте тоже можно исправить по новому разрешению учредителя', async () => {
    const [{ id: terminalId }] = await rows<{ id: string }>(sql`select id from card_terminals where location_id = ${w.loc.rest1}`);
    const day = await shift(w.ctx.rest1, 0, 100_000, [{ kind: 'revenue_cash', amount: 100_000 }]);
    at('2026-12-08T04:00:00Z');
    await closeWeek();
    const withCard = (amount: number): ShiftLineInput[] => [{ kind: 'revenue_cash', amount: 100_000 }, { kind: 'revenue_card', terminalId, amount }];
    const statusOf = async () => (await rows<{ status: string }>(sql`select status from daily_reports where id = ${day.reportId}`))[0].status;
    const first = must(await requestReportEdit(w.ctx.rest1, { idempotencyKey: key(), reportId: day.reportId, reason: 'забыли выручку по карте' })) as { requestId: string };
    must(await decideClosedEdit(w.ctx.admin, { requestId: first.requestId, decision: 'approved' }));
    must(await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId: day.shiftId, reason: 'забыли выручку по карте', closedEditId: first.requestId, lines: withCard(5_000) }));
    const afterFirst = await statusOf();

    // одно разрешение — одна ревизия: по первому разрешению вторую правку не сделать
    const reuse = await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId: day.shiftId, reason: 'опечатка в сумме по карте', closedEditId: first.requestId, lines: withCard(6_000) });

    // Act: в исправленном отчёте снова опечатка — управляющий просит второе разрешение той же кнопкой отчёта, учредитель разрешает
    const asked = await requestReportEdit(w.ctx.rest1, { idempotencyKey: key(), reportId: day.reportId, reason: 'опечатка в сумме по карте' });
    const permit = asked.ok ? asked.data.requestId : null;
    if (permit) must(await decideClosedEdit(w.ctx.admin, { requestId: permit, decision: 'approved' }));
    const second = permit
      ? await reviseReport(w.ctx.rest1, { idempotencyKey: key(), shiftId: day.shiftId, reason: 'опечатка в сумме по карте', closedEditId: permit, lines: withCard(6_000) })
      : asked;

    // Assert: отчёт в закрытой неделе остаётся «закрыт», выручка по карте — по последней правке
    const [{ card }] = await rows<{ card: string }>(sql`select coalesce(sum(amount_delta), 0)::bigint as card from money_movements where flow = 'revenue_card'`);
    expect({ afterFirst, reuse: outcome(reuse), askByReport: outcome(asked), secondRevision: outcome(second), status: await statusOf(), card: Number(card) })
      .toEqual({ afterFirst: 'closed', reuse: 'CONFLICT money.err.closedEditUsed', askByReport: 'OK', secondRevision: 'OK', status: 'closed', card: 6_000 });
  });
});

describe('MONEY-11: главного бухгалтера нет — шаг «проверил» за него проходит учредитель', () => {
  it('выдача из главной кассы, ждущая проверки, стоит в задачах учредителя', async () => {
    // Arrange: второй учредитель завёл оплату поставщику из главной кассы
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'main_cash' }, amount: 1_000_000 }));
    const pending = must(await paySupplierFromMainCash(w.ctx.admin2, { idempotencyKey: key(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 10_000,
      invoiceFileId: await fakePhoto(w.ctx.admin2, { purpose: 'receipt' }) })) as { docId: string; status: string };
    expect(pending.status).toBe('awaiting_approval');
    const taskId = `money.approvals:${pending.docId}`;
    const has = async (ctx: Ctx) => (must(await listMyTasks(ctx)) as { items: { id: string }[] }).items.some((t) => t.id === taskId);
    // пока главный бухгалтер работает, шаг «проверил» — его задача, а не учредителя
    const whileChiefWorks = { chief: await has(w.ctx.chief), founder: await has(w.ctx.admin) };

    // Act: главный бухгалтер уволен
    await getDb().execute(sql`update users set is_active = false where id = ${w.ctx.chief.actor.userId}`);
    const tasks = must(await listMyTasks(w.ctx.admin)) as { items: { id: string }[]; total: number };
    const vacant = { founder: tasks.items.some((t) => t.id === taskId), author: await has(w.ctx.admin2), countIsList: (await countMyTasks(w.ctx.admin)) === tasks.total };
    const decided = await decideMainCashIssue(w.ctx.admin, { docId: pending.docId, step: 'check', decision: 'approved' });

    // Assert: команда учредителя пускает (правило `approvalVacancy`), значит и задача у него; автору своё предложение не приходит; значок = списку
    expect({ whileChiefWorks, vacant, decided: outcome(decided) })
      .toEqual({ whileChiefWorks: { chief: true, founder: false }, vacant: { founder: true, author: false, countIsList: true }, decided: 'OK' });
  });
});
