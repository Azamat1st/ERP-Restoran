// «Уже учтён в ERP» (таск 18; часть D+E, решение 3; истории D9–D11): строка выписки, уже введённая в ERP вручную до выписки
// (денежный документ со счёта, возврат подотчёта на счёт), не проводится второй раз: подсказка, решение без движений, «Вернуть к разбору».
// Выписки ниже — ЗАГОТОВКИ стандарта 1CClientBankExchange, реквизиты заведомо ненастоящие.
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, bankLineDecisions, bankLines, expenseArticles, moneyMovements } from '@/db/schema';
import { closePeriod, createMoneyDoc, ensurePlace, postOpeningBalance, transitionMoneyDoc } from '@/domain/money';
import { buildCtx } from '@/domain/identity';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { confirmAdvanceReceived, confirmAdvanceReturn, issueAdvance, returnAdvanceRemainder } from '@/domain/payables';
import { listMyTasks } from '@/domain/reports/tasks';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { RECORDED_REVERSED_SOURCE, applyRules, decideBankLine, listBankLines, uploadStatement, upsertBankRule } from './index';

const NOW = new Date('2026-12-07T08:00:00Z');
let w: World;
let acc1: { id: Id; number: string };
let acc2: { id: Id; number: string };
const k = () => randomUUID();
type R = { ok: boolean; error?: { code: string; messageKey?: string } };
const must = <T>(r: { ok: true; data: T } | { ok: false }): T => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const code = (r: R) => (r.ok ? 'OK' : r.error!.messageKey && !r.error!.messageKey.startsWith('errors.') ? `${r.error!.code} ${r.error!.messageKey}` : r.error!.code);

/** `account` — счёт второй стороны (по умолчанию чужой): счёт своего ИП делает строку парой перевода. */
type Pay = { n: string; date: string; amount: string; out: boolean; name?: string; inn?: string; account?: string };
/** Выписка счёта `account` за 01–07.12.2026; остатки шапки не проверяются (пусто — тревоги нет). */
const statement = (account: string, pays: Pay[]) => [
  '1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'Отправитель=Заготовка', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026',
  `РасчСчет=${account}`, 'КонецРасчСчет',
  ...pays.flatMap((p) => ['СекцияДокумент=Платежное поручение', `Номер=${p.n}`, `Дата=${p.date}`, `Сумма=${p.amount}`,
    `ПлательщикСчет=${p.out ? account : (p.account ?? '40702810000000000555')}`, `ПлательщикИНН=${p.out ? '0000000001' : (p.inn ?? '7700000055')}`, `Плательщик1=${p.out ? 'ИП Заготовка' : (p.name ?? 'Иванов Заготовка')}`,
    `ПолучательСчет=${p.out ? (p.account ?? '40702810000000000444') : account}`, `ПолучательИНН=${p.out ? (p.inn ?? '7700000044') : '0000000001'}`, `Получатель1=${p.out ? (p.name ?? 'ООО Аренда Заготовка') : 'ИП Заготовка'}`,
    p.out ? `ДатаСписано=${p.date}` : `ДатаПоступило=${p.date}`, 'НазначениеПлатежа=Заготовка', 'КонецДокумента']),
  'КонецФайла', ''].join('\r\n');

async function upload(account: string, pays: Pay[], ctx: Ctx = w.ctx.chief): Promise<Id[]> {
  must(await uploadStatement(ctx, { bytes: new TextEncoder().encode(statement(account, pays)), format: '1c' }));
  return (await getDb().select({ id: bankLines.id }).from(bankLines).orderBy(bankLines.date, bankLines.docNumber)).map((l) => l.id);
}
const lastDecision = async (lineId: Id) => (await getDb().select().from(bankLineDecisions).where(eq(bankLineDecisions.lineId, lineId)).orderBy(bankLineDecisions.id)).at(-1)!;
const articleId = async () => (await getDb().select({ id: expenseArticles.id }).from(expenseArticles).limit(1))[0].id;
const placeOf = (accountId: Id, legalEntityId: Id) => withTx((tx) => ensurePlace(tx, { kind: 'bank_account', refId: accountId, legalEntityId }, NOW));

/** Расход со счёта, введённый вручную до выписки: денежный документ `done` датой `date`. Возвращает id движения на счёте. */
async function manualExpense(amount: number, date: string, opts: { account?: { id: Id }; legalEntityId?: Id; cancel?: boolean } = {}): Promise<{ docId: Id; number: number; movementId: number }> {
  const legalEntityId = opts.legalEntityId ?? LE.ip1;
  const fromPlaceId = await placeOf((opts.account ?? acc1).id, legalEntityId);
  const doc = await withTx(async (tx) => {
    const created = await createMoneyDoc(tx, w.ctx.chief, { type: 'main_cash_issue', flow: 'expense', fromPlaceId, amount, articleId: await articleId(), legalEntityId,
      counterparty: 'ООО Аренда Заготовка', businessDate: date, idempotencyKey: k() });
    await transitionMoneyDoc(tx, w.ctx.chief, { docId: created.id, to: 'done', allowOverdraft: true });
    if (opts.cancel) await transitionMoneyDoc(tx, w.ctx.chief, { docId: created.id, to: 'cancelled', reason: 'ошибка ввода' });
    return created;
  });
  const [m] = await getDb().select({ id: moneyMovements.id }).from(moneyMovements).where(and(eq(moneyMovements.sourceKind, 'doc'), eq(moneyMovements.sourceId, doc.id)));
  return { docId: doc.id, number: doc.number, movementId: m.id };
}
const lineMoves = async (lineId: Id) => getDb().select().from(moneyMovements).where(and(eq(moneyMovements.sourceKind, 'bank_line'), eq(moneyMovements.sourceId, lineId)));
const balanceOf = async (account = acc1, legalEntityId: Id = LE.ip1) => {
  const placeId = await placeOf(account.id, legalEntityId);
  return Number((await getDb().execute(sql`select coalesce(sum(amount_delta), 0)::bigint as b from money_movements where place_id = ${placeId}`)).rows[0].b);
};
const viewOf = async (lineId: Id, ctx: Ctx = w.ctx.chief) => must(await listBankLines(ctx)).find((l) => l.id === lineId)!;
/** Строки «Задач» источника «запись в ERP отменена» у роли в её пространстве. */
const taskIds = async (key: keyof World['ctx']) =>
  must(await listMyTasks(await buildCtx(w.ctx[key].actor, NOW, null), { source: RECORDED_REVERSED_SOURCE })).items.map((t) => t.id);

/** Ждёт, пока `n` соединений этой базы встанут в ожидание замка (запись решения или блокировка движения). */
async function untilWaitingOnLock(n: number): Promise<void> {
  const POLL_MS = 20;
  const MAX_POLLS = 250;
  for (let i = 0; i < MAX_POLLS; i += 1) {
    const r = await getDb().execute<{ n: string }>(sql`select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
    if (Number(r.rows[0].n) >= n) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error(`замка ждут меньше ${n}`);
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(NOW);
  const accs = await getDb().select().from(bankAccounts);
  const a1 = accs.find((a) => a.legalEntityId === LE.ip1)!;
  const a2 = accs.find((a) => a.legalEntityId === LE.ip2)!;
  acc1 = { id: a1.id, number: a1.accountNumber };
  acc2 = { id: a2.id, number: a2.accountNumber };
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'bank_account', refId: acc1.id, legalEntityId: LE.ip1 }, amount: 10_000_000, businessDate: '2026-11-30' }));
});

describe('подсказка «Похоже на уже введённое» и классификация', () => {
  it('расход со счёта 15 000 ₽ от 03.12 и строка −15 000 ₽ от 04.12: «Предложено» с кандидатом, хотя правило подошло бы', async () => {
    must(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchInn: '7700000044', matchPayee: null, matchWords: null, flow: 'expense', articleId: await articleId(), incomeArticleId: null, locationId: null, priority: 100, isActive: true }));
    const exp = await manualExpense(1_500_000, '2026-12-03');
    const [lineId] = await upload(acc1.number, [{ n: '12', date: '04.12.2026', amount: '15000.00', out: true }]);
    expect(await lastDecision(lineId)).toMatchObject({ status: 'suggested', links: { recordedCandidateIds: [exp.movementId] } });
    expect(await lineMoves(lineId)).toEqual([]);
    expect((await viewOf(lineId)).recorded).toEqual([{ movementId: exp.movementId, date: '2026-12-03', amount: 1_500_000, flow: 'expense',
      source: { kind: 'doc', docType: 'main_cash_issue', number: exp.number }, text: 'ООО Аренда Заготовка', article: expect.objectContaining({ name: expect.any(String) }), reversed: false }]);
  });

  it('правило подбора: та же сумма, тот же счёт, день ±3, живое движение не из выписки; ближайшие по дате, до трёх', async () => {
    const [z] = await upload(acc1.number, [{ n: '1', date: '05.12.2026', amount: '10000.00', out: true, inn: '7700000066' }]);
    expect(code(await decideBankLine(w.ctx.chief, { lineId: z, decision: 'post', flow: 'expense', articleId: await articleId() }))).toBe('OK'); // движение из выписки
    const minus3 = await manualExpense(1_000_000, '2026-12-02');
    const plus3 = await manualExpense(1_000_000, '2026-12-08');
    await manualExpense(1_000_000, '2026-12-01'); // −4 дня
    await manualExpense(1_000_000, '2026-12-09'); // +4 дня
    await manualExpense(999_900, '2026-12-05'); // другая сумма
    await manualExpense(1_000_000, '2026-12-05', { account: acc2, legalEntityId: LE.ip2 }); // другой счёт
    await manualExpense(1_000_000, '2026-12-06', { cancel: true }); // документ отменён: движение обращено
    const ids = await upload(acc1.number, [{ n: '2', date: '05.12.2026', amount: '10000.00', out: true, inn: '7700000077' }]);
    const x = ids.find((id) => id !== z)!;
    expect(await lastDecision(x)).toMatchObject({ status: 'suggested', links: { recordedCandidateIds: [minus3.movementId, plus3.movementId] } });
    // введены после выписки: подсказка пересчитывается при чтении — ближайшие по дате, не больше трёх
    const same = await manualExpense(1_000_000, '2026-12-05');
    const closer = await manualExpense(1_000_000, '2026-12-04');
    expect((await viewOf(x)).recorded.map((c) => c.movementId)).toEqual([same.movementId, closer.movementId, minus3.movementId]);
  });

  it('бухгалтеру по ИП подсказка и «с чем совпала» — вид, номер, дата, сумма, статья: без контрагента, причины и автора документа', async () => {
    const exp = await manualExpense(1_500_000, '2026-12-03');
    const [lineId] = await upload(acc1.number, [{ n: '12', date: '04.12.2026', amount: '15000.00', out: true }]);
    const bare = { movementId: exp.movementId, date: '2026-12-03', amount: 1_500_000, flow: 'expense', source: { kind: 'doc', docType: 'main_cash_issue', number: exp.number },
      article: expect.objectContaining({ name: expect.any(String) }), reversed: false };
    expect((await viewOf(lineId, w.ctx.ipacc)).recorded).toEqual([{ ...bare, text: null }]);
    expect((await viewOf(lineId, w.ctx.chief)).recorded).toEqual([{ ...bare, text: 'ООО Аренда Заготовка' }]);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'recorded', movementId: exp.movementId }))).toBe('OK');
    expect([(await viewOf(lineId, w.ctx.ipacc)).recordedAs, (await viewOf(lineId, w.ctx.admin)).recordedAs]).toEqual([{ ...bare, text: null }, { ...bare, text: 'ООО Аренда Заготовка' }]);
  });

  it('перевод между своими ИП, уже введённый в ERP: пара не проводится второй раз — обе строки «Предложено» с переводом-кандидатом', async () => {
    const [from, to] = [await placeOf(acc1.id, LE.ip1), await placeOf(acc2.id, LE.ip2)];
    const doc = await withTx(async (tx) => {
      const created = await createMoneyDoc(tx, w.ctx.chief, { type: 'main_cash_issue', flow: 'transfer', fromPlaceId: from, toPlaceId: to, amount: 500_000, legalEntityId: LE.ip1,
        reason: 'перевод между ИП', businessDate: '2026-12-03', idempotencyKey: k() });
      await transitionMoneyDoc(tx, w.ctx.chief, { docId: created.id, to: 'done', allowOverdraft: true });
      return created;
    });
    const legOn = async (placeId: Id) => (await getDb().select({ id: moneyMovements.id }).from(moneyMovements)
      .where(and(eq(moneyMovements.sourceId, doc.id), eq(moneyMovements.placeId, placeId))))[0].id;
    const unrelated = await manualExpense(700_000, '2026-12-04'); // расход той же суммы, что у второй пары, — не перевод: пару не держит
    const before = [await balanceOf(), await balanceOf(acc2, LE.ip2)];
    const [outLine, otherPair] = await upload(acc1.number, [{ n: '7', date: '04.12.2026', amount: '5000.00', out: true, account: acc2.number },
      { n: '8', date: '04.12.2026', amount: '7000.00', out: true, account: acc2.number }]);
    expect(await lastDecision(outLine)).toMatchObject({ status: 'suggested', links: { recordedCandidateIds: [await legOn(from)] } });
    expect(await lastDecision(otherPair)).toMatchObject({ status: 'excluded', flow: 'transfer', note: 'pair' });
    expect((await viewOf(otherPair)).recorded).toEqual([]);
    expect(unrelated.movementId).toBeGreaterThan(0);
    const inLine = (await upload(acc2.number, [{ n: '7', date: '04.12.2026', amount: '5000.00', out: false, account: acc1.number, inn: '0000000002' }]))
      .find((id) => id !== outLine && id !== otherPair)!;
    expect(await lastDecision(inLine)).toMatchObject({ status: 'suggested', links: { recordedCandidateIds: [await legOn(to)] } });
    expect([await lineMoves(outLine), await lineMoves(inLine)]).toEqual([[], []]);
    expect([await balanceOf(), await balanceOf(acc2, LE.ip2)]).toEqual([before[0] - 700_000, before[1] + 700_000]); // провелась только вторая пара
  });

  it('возврат подотчёта на счёт и выдача со счёта находятся; «Уже учтён» — остаток счёта не удваивается', async () => {
    const adv = must(await issueAdvance(w.ctx.chief, { idempotencyKey: k(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 1_000_000, source: 'bank_account', bankAccountId: acc1.id }));
    must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }));
    must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: k(), advanceId: adv.advanceId, amount: 400_000 }));
    must(await confirmAdvanceReturn(w.ctx.chief, { advanceId: adv.advanceId }));
    const before = await balanceOf();
    expect(before).toBe(10_000_000 - 1_000_000 + 400_000);
    const [issueLine, returnLine] = await upload(acc1.number, [{ n: '3', date: '07.12.2026', amount: '10000.00', out: true, name: 'Закупщик Заготовка' },
      { n: '4', date: '07.12.2026', amount: '4000.00', out: false, name: 'Закупщик Заготовка' }]);
    const issueView = await viewOf(issueLine);
    const returnView = await viewOf(returnLine);
    expect([issueView.status, issueView.recorded.map((c) => c.flow)]).toEqual(['suggested', ['advance_issue']]);
    expect([returnView.status, returnView.recorded.map((c) => [c.flow, c.amount, c.source.kind])]).toEqual(['suggested', [['advance_return', 400_000, 'doc']]]);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: returnLine, decision: 'recorded', movementId: returnView.recorded[0].movementId }))).toBe('OK');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: issueLine, decision: 'recorded', movementId: issueView.recorded[0].movementId }))).toBe('OK');
    expect(await lineMoves(returnLine)).toEqual([]);
    expect(await balanceOf()).toBe(before);
    const after = await viewOf(returnLine);
    expect([after.status, after.note, after.recordedAs?.flow]).toEqual(['excluded', 'alreadyInErp', 'advance_return']);
  });
});

describe('правило авто-разноса и решения «Уже учтён в ERP» / «Вернуть к разбору»', () => {
  const rule = async () => must(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchInn: '7700000044', matchPayee: null, matchWords: null, flow: 'expense', articleId: await articleId(), incomeArticleId: null, locationId: null, priority: 100, isActive: true }));
  const line15 = async () => (await upload(acc1.number, [{ n: '12', date: '04.12.2026', amount: '15000.00', out: true }]))[0];
  /** Та же строка −15 000 ₽ от 04.12 другим номером платёжки — новый файл, строка-повтор становится «Возможный дубль». */
  const line15WithNumber = (n: string) => upload(acc1.number, [{ n, date: '04.12.2026', amount: '15000.00', out: true }]);

  it('«Применить» правила не проводит строку «Разобрать», у которой появилось похожее движение', async () => {
    const lineId = await line15();
    expect((await lastDecision(lineId)).status).toBe('to_sort');
    await manualExpense(1_500_000, '2026-12-03');
    await rule();
    expect(must(await applyRules(w.ctx.chief))).toEqual({ applied: 0 });
    expect((await lastDecision(lineId)).status).toBe('to_sort');
    expect(await lineMoves(lineId)).toEqual([]);
  });

  it('«Уже учтён»: строка исключена без движений; вторая строка то же движение не забирает; отменённый документ — recordedGone', async () => {
    const exp = await manualExpense(1_500_000, '2026-12-03');
    const cancelled = await manualExpense(1_500_000, '2026-12-04', { cancel: true });
    const before = await balanceOf();
    const [first, second] = await upload(acc1.number, [{ n: '12', date: '04.12.2026', amount: '15000.00', out: true }, { n: '13', date: '05.12.2026', amount: '15000.00', out: true, inn: '7700000088' }]);
    expect((await viewOf(second)).recorded.map((c) => c.movementId)).toEqual([exp.movementId]);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: first, decision: 'recorded' }))).toBe('VALIDATION');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: first, decision: 'recorded', movementId: cancelled.movementId }))).toBe('CONFLICT bank.err.recordedGone');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: first, decision: 'recorded', movementId: exp.movementId }))).toBe('OK');
    expect(await lastDecision(first)).toMatchObject({ status: 'excluded', note: 'alreadyInErp', links: { recordedMovementId: exp.movementId, noPost: true } });
    expect(await lineMoves(first)).toEqual([]);
    expect(await balanceOf()).toBe(before);
    expect((await viewOf(second)).recorded).toEqual([]);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: second, decision: 'recorded', movementId: exp.movementId }))).toBe('CONFLICT bank.err.recordedGone');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: first, decision: 'recorded', movementId: exp.movementId }))).toBe('CONFLICT bank.err.alreadyDecided');
    expect((await viewOf(first)).recordedAs).toMatchObject({ movementId: exp.movementId, amount: 1_500_000, source: { kind: 'doc', number: exp.number } });
  });

  it('«Вернуть к разбору» → «Разобрать», подсказка снова видна; не «Уже учтён» — notReopenable', async () => {
    const exp = await manualExpense(1_500_000, '2026-12-03');
    const lineId = await line15();
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'reopen' }))).toBe('CONFLICT bank.err.notReopenable');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'recorded', movementId: exp.movementId }))).toBe('OK');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'reopen' }))).toBe('OK');
    expect(await lastDecision(lineId)).toMatchObject({ status: 'to_sort', note: 'recordedUndone' });
    expect((await viewOf(lineId)).recorded.map((c) => c.movementId)).toEqual([exp.movementId]);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'reopen' }))).toBe('CONFLICT bank.err.notReopenable');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'exclude' }))).toBe('OK');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'reopen' }))).toBe('CONFLICT bank.err.notReopenable');
    expect(await lineMoves(lineId)).toEqual([]);
  });

  it('гонка: две строки одновременно отмечают одно движение — одна «Уже учтён», вторая recordedGone', async () => {
    const exp = await manualExpense(1_500_000, '2026-12-03');
    const [first, second] = await upload(acc1.number, [{ n: '12', date: '04.12.2026', amount: '15000.00', out: true }, { n: '13', date: '05.12.2026', amount: '15000.00', out: true, inn: '7700000088' }]);
    let both: Promise<R[]> | null = null;
    // запись решений придержана: обе команды успевают проверить «не занято» до того, как первая сохранит своё
    await withTx(async (tx) => {
      await tx.execute(sql`lock table bank_line_decisions in exclusive mode`);
      both = Promise.all([first, second].map((lineId) => decideBankLine(w.ctx.ipacc, { lineId, decision: 'recorded', movementId: exp.movementId })));
      await untilWaitingOnLock(2);
    });
    expect((await both!).map(code).sort()).toEqual(['CONFLICT bank.err.recordedGone', 'OK']);
    expect((await getDb().select().from(bankLineDecisions).where(sql`${bankLineDecisions.links}->>'recordedMovementId' = ${String(exp.movementId)}`))).toHaveLength(1);
  });

  it('«Разные» у возможного дубля с похожим движением — «Предложено» с кандидатом, правило не проводит, движений нет', async () => {
    await rule();
    const [a] = await line15WithNumber('12');
    const exp = await manualExpense(1_500_000, '2026-12-03');
    const b = (await line15WithNumber('14')).find((id) => id !== a)!;
    expect((await lastDecision(b)).status).toBe('possible_duplicate');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: b, decision: 'different' }))).toBe('OK');
    expect(await lastDecision(b)).toMatchObject({ status: 'suggested', links: { recordedCandidateIds: [exp.movementId] } });
    expect(await lineMoves(b)).toEqual([]);
  });

  it('документ отменили после «Уже учтён»: «с чем совпала» помечено обращённым, строка — в задачах банка своих ИП; «Вернуть к разбору» её оттуда убирает', async () => {
    const exp = await manualExpense(1_500_000, '2026-12-03');
    const lineId = await line15();
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'recorded', movementId: exp.movementId }))).toBe('OK');
    expect((await viewOf(lineId)).recordedAs).toMatchObject({ movementId: exp.movementId, reversed: false });
    expect(await taskIds('ipacc')).toEqual([]);
    await withTx((tx) => transitionMoneyDoc(tx, w.ctx.chief, { docId: exp.docId, to: 'cancelled', reason: 'ошибка ввода' }));
    const view = await viewOf(lineId);
    expect([view.status, view.note, view.recordedAs?.movementId, view.recordedAs?.reversed]).toEqual(['excluded', 'alreadyInErp', exp.movementId, true]);
    const task = `${RECORDED_REVERSED_SOURCE}:${lineId}`;
    expect([await taskIds('ipacc'), await taskIds('chief'), await taskIds('admin'), await taskIds('ipacc2')]).toEqual([[task], [task], [task], []]);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'reopen' }))).toBe('OK');
    expect([await taskIds('ipacc'), await taskIds('chief')]).toEqual([[], []]);
    expect((await viewOf(lineId)).recorded).toEqual([]); // обращённое движение подсказкой не возвращается
  });

  it('бухгалтер чужого ИП — FORBIDDEN даже по id; закрытая неделя банка — money.err.periodClosed для обоих решений', async () => {
    const exp = await manualExpense(1_500_000, '2026-12-03');
    const exp2 = await manualExpense(2_000_000, '2026-12-03');
    const [lineId, other] = await upload(acc1.number, [{ n: '12', date: '04.12.2026', amount: '15000.00', out: true }, { n: '20', date: '04.12.2026', amount: '20000.00', out: true }]);
    expect(code(await decideBankLine(w.ctx.ipacc2, { lineId, decision: 'recorded', movementId: exp.movementId }))).toBe('FORBIDDEN');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'recorded', movementId: exp.movementId }))).toBe('OK');
    expect(code(await decideBankLine(w.ctx.ipacc2, { lineId, decision: 'reopen' }))).toBe('FORBIDDEN');
    expect((await lastDecision(lineId)).note).toBe('alreadyInErp');
    await withTx((tx) => closePeriod(tx, w.ctx.chief, { kind: 'bank_week', scopeKey: 'all', periodKey: '2026-11-30' }));
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId, decision: 'reopen' }))).toBe('CONFLICT money.err.periodClosed');
    expect((await lastDecision(lineId)).note).toBe('alreadyInErp');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: other, decision: 'recorded', movementId: exp2.movementId }))).toBe('CONFLICT money.err.periodClosed');
    expect((await lastDecision(other)).status).toBe('suggested');
  });
});
