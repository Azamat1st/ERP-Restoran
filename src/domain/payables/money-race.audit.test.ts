// Аудит 2026-12 (money): воспроизведения MONEY-3, MONEY-4, MONEY-9 настоящими параллельными вызовами. Тесты утверждают ПРАВИЛЬНОЕ поведение и сейчас красные.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { confirmCashTransfer, countShiftClose, createCashHandover, createCashPickup, openShift, recordCashAudit, submitShift, type ShiftLineInput } from '@/domain/cash';
import { decideMainCashIssue } from '@/domain/cash/transfers';
import { createWorker } from '@/domain/identity';
import { postOpeningBalance, upsertExpenseArticle } from '@/domain/money';
import type { Ctx } from '@/domain/platform/types';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE, REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { createPaymentRequest, issueAdvance, paySupplierFromMainCash } from './index';

let w: World;
const key = () => randomUUID();
type Outcome = { ok: boolean; data?: unknown; error?: { code: string; messageKey?: string } };
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => {
  if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`);
  return r.data as T;
};
const rows = async <T>(query: ReturnType<typeof sql>): Promise<T[]> => (await getDb().execute(query)).rows as T[];
/** Два вызова одновременно; исключение (его пользователь видит как «Что-то пошло не так») — строкой с кодом Postgres. */
async function together(calls: Promise<Outcome>[]): Promise<string[]> {
  const settled = await Promise.allSettled(calls);
  return settled.map((s) => {
    if (s.status === 'rejected') return `исключение ${String((s.reason as { cause?: { code?: string } })?.cause?.code ?? s.reason)}`;
    return s.value.ok ? 'OK' : `${s.value.error?.code} ${s.value.error?.messageKey}`;
  });
}
const ROUNDS = 6;

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-01T04:00:00Z'));
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'main_cash' }, amount: 50_000_000 }));
});

describe('MONEY-3: два ресторана сдают смену в одну минуту, в обеих — расходы «в долг» тем же двум поставщикам', () => {
  it('обе смены сдаются, порядок строк в форме не важен', async () => {
    const article = must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Хозтовары' })) as { id: string };
    const worker2 = must(await createWorker(w.ctx.admin, { idempotencyKey: key(), fullName: 'Кассир второго ресторана', locationId: w.loc.rest2, pin: '4321' })) as { workerId: string };
    const prepare = async (ctx: Ctx, locationId: string, signer: { workerId: string; pin: string }, round: number, supplierOrder: string[]) => {
      const receipt = await fakePhoto(ctx, { purpose: 'receipt' });
      const lines: ShiftLineInput[] = [{ kind: 'revenue_cash', amount: 100_000 },
        ...supplierOrder.map((supplierId): ShiftLineInput => ({ kind: 'expense', articleId: article.id, payee: 'поставщик', amount: 10_000, paidBy: 'debt', supplierId, photoFileId: receipt }))];
      const opened = must(await openShift(ctx, { idempotencyKey: key(), locationId, kind: 'single', openedCount: round * 100_000 })) as { shiftId: string };
      must(await countShiftClose(ctx, { shiftId: opened.shiftId, closingCount: (round + 1) * 100_000, lines, signer }));
      return () => submitShift(ctx, { shiftId: opened.shiftId, submitKey: key(), lines });
    };
    const failures: string[] = [];

    for (let round = 0; round < ROUNDS; round += 1) {
      w.setNow(new Date(Date.UTC(2026, 11, 1 + round, 4)));
      const first = await prepare(w.ctx.rest1, w.loc.rest1, { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN }, round, [w.suppliers.meatYard, w.suppliers.dairy]);
      const second = await prepare(w.ctx.rest2, w.loc.rest2, { workerId: worker2.workerId, pin: '4321' }, round, [w.suppliers.dairy, w.suppliers.meatYard]);
      failures.push(...(await together([first(), second()])).filter((o) => o !== 'OK'));
    }

    expect(failures).toEqual([]);
  });
});

describe('MONEY-4: главный бухгалтер утверждает оплату поставщику, пока идёт новая оплата тому же поставщику', () => {
  it('обе операции проходят', async () => {
    const failures: string[] = [];

    for (let round = 0; round < ROUNDS; round += 1) {
      const pending = must(await paySupplierFromMainCash(w.ctx.admin, { idempotencyKey: key(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 10_000,
        invoiceFileId: await fakePhoto(w.ctx.admin, { purpose: 'receipt' }) })) as { docId: string; status: string };
      expect(pending.status).toBe('awaiting_approval');
      const photo = await fakePhoto(w.ctx.chief, { purpose: 'receipt' });
      failures.push(...(await together([
        decideMainCashIssue(w.ctx.chief, { docId: pending.docId, step: 'check', decision: 'approved' }),
        paySupplierFromMainCash(w.ctx.chief, { idempotencyKey: key(), supplierId: w.suppliers.meatYard, legalEntityId: LE.ip1, amount: 5_000, invoiceFileId: photo }),
      ])).filter((o) => o !== 'OK'));
    }

    expect(failures).toEqual([]);
  });
});

describe('MONEY-9: двойное нажатие — два одинаковых запроса с одним ключом одновременно', () => {
  it('оба получают тот же результат (второй — повтор), а не отказ и не исключение', async () => {
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: 300_000 }));
    type Replayable = Outcome & { replayed?: boolean };
    const seen: Record<string, string[]> = {};
    /** Сколько из двух ответов — повтор (`replayed` у результата или в его данных) и одна ли запись в обоих. */
    const answers: Record<string, { replays: number; sameRecord: boolean }> = {};
    const twice = async (name: string, idOf: string, call: () => Promise<Replayable>) => {
      const settled = await Promise.allSettled([call(), call()]);
      seen[name] = (await together(settled.map((r) => (r.status === 'fulfilled' ? Promise.resolve(r.value) : Promise.reject(r.reason))))).sort();
      const done = settled.flatMap((r) => (r.status === 'fulfilled' && r.value.ok ? [r.value] : []));
      const data = done.map((r) => r.data as Record<string, unknown>);
      answers[name] = { replays: done.filter((r, i) => r.replayed === true || data[i].replayed === true).length,
        sameRecord: data.length === 2 && data[0][idOf] === data[1][idOf] };
    };

    const pickupKey = key();
    await twice('снятие кассы', 'docId', () => createCashPickup(w.ctx.cashman, { idempotencyKey: pickupKey, locationId: w.loc.rest1, counted: 300_000 }));
    const [pickup] = await rows<{ id: string }>(sql`select id from money_docs where type = 'cash_pickup'`);
    must(await confirmCashTransfer(w.ctx.rest1, { docId: pickup.id }));
    const handoverKey = key();
    await twice('сдача в главную кассу', 'docId', () => createCashHandover(w.ctx.cashman, { idempotencyKey: handoverKey, amount: 100_000 }));
    const advanceKey = key();
    await twice('выдача подотчёта', 'advanceId', () => issueAdvance(w.ctx.chief, { idempotencyKey: advanceKey, purchaserUserId: w.ctx.purchaser.actor.userId, amount: 100_000, source: 'main_cash' }));
    const requestKey = key();
    await twice('заявка на оплату', 'id', () => createPaymentRequest(w.ctx.chief, { idempotencyKey: requestKey, supplierId: w.suppliers.meatYard, amount: 9_000, legalEntityId: LE.ip1,
      purpose: 'оплата накладной', dueDate: '2026-12-05' }));
    const shiftKey = key();
    await twice('открытие смены', 'shiftId', () => openShift(w.ctx.rest1, { idempotencyKey: shiftKey, locationId: w.loc.rest1, kind: 'single', openedCount: 0 }));
    const openingKey = key();
    await twice('начальный остаток', 'docId', () => postOpeningBalance(w.ctx.chief, { idempotencyKey: openingKey, place: { kind: 'point_till', locationId: w.loc.rest2 }, amount: 1_000 }));
    // то же, когда место уже есть: второй запрос доходит до создания документа, а не до проверки «остаток уже внесён»
    const openingKey2 = key();
    await twice('начальный остаток (место уже есть)', 'docId', () => postOpeningBalance(w.ctx.chief, { idempotencyKey: openingKey2, place: { kind: 'manager_cash', userId: w.ctx.cashman.actor.userId }, amount: 1_000 }));
    const auditKey = key();
    await twice('пересчёт главной кассы', 'docId', () => recordCashAudit(w.ctx.admin, { idempotencyKey: auditKey, counted: 50_000_000 }));

    const names = ['снятие кассы', 'сдача в главную кассу', 'выдача подотчёта', 'заявка на оплату', 'открытие смены', 'начальный остаток', 'начальный остаток (место уже есть)',
      'пересчёт главной кассы'];
    const [records] = await rows<Record<string, string>>(sql`select
      (select count(*) from money_docs where type = 'cash_pickup') as pickups, (select count(*) from money_docs where type = 'cash_handover') as handovers,
      (select count(*) from advances) as advances, (select count(*) from payment_requests) as requests, (select count(*) from shifts) as shifts,
      (select count(*) from money_docs where type = 'opening_balance') as openings, (select count(*) from money_docs where type = 'main_cash_recount') as recounts`);
    expect({ seen, answers, records }).toEqual({
      seen: Object.fromEntries(names.map((n) => [n, ['OK', 'OK']])),
      // ровно один из двух ответов — повтор, и оба называют одну запись
      answers: Object.fromEntries(names.map((n) => [n, { replays: 1, sameRecord: true }])),
      // начальных остатков четыре: главная касса (beforeEach), касса rest1 и два из этого теста
      records: { pickups: '1', handovers: '1', advances: '1', requests: '1', shifts: '1', openings: '4', recounts: '1' },
    });
  });
});
