// Аудит 2026-12 (paybank): находки по банку. Каждый тест утверждает правильное поведение; `it.skip` — находка ещё не исправлена.
// Запуск: DATABASE_URL_TEST=postgresql://localhost:5432/erp_audpay_test npx vitest run src/domain/bank/paybank.audit.test.ts
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, bankLineDecisions, bankLines } from '@/db/schema';
import { ensurePlace, postOpeningBalance } from '@/domain/money';
import { cancelPaymentRequest, createPaymentRequest, decidePaymentRequest, markRequestSent, postOpeningSupplierDebt } from '@/domain/payables';
import { withTx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { closeBankWeek, decideBankLine, uploadStatement, upsertBankRule } from './index';
import { parseTableRows, readTable, suggestMapping } from './table';

const NOW = new Date('2026-12-07T08:00:00Z');
const WEEK = '2026-11-30';
let w: World;
let acc1: { id: Id; number: string };
const k = () => randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data as T; };
const code = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : `${r.error!.code} ${r.error!.messageKey ?? ''}`);

type Pay = { n: string; date: string; amount: string; name: string; inn: string; account?: string };
type Head = { opening: string; totalIn: string; totalOut: string; closing: string };
/** Выписка 1С: все платежи — списания со счёта `account`. */
const statement = (account: string, pays: Pay[], head?: Head): Uint8Array => new TextEncoder().encode([
  '1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'Отправитель=Заготовка', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026', `РасчСчет=${account}`,
  ...(head ? [`НачальныйОстаток=${head.opening}`, `ВсегоПоступило=${head.totalIn}`, `ВсегоСписано=${head.totalOut}`, `КонечныйОстаток=${head.closing}`] : []), 'КонецРасчСчет',
  ...pays.flatMap((p) => ['СекцияДокумент=Платежное поручение', `Номер=${p.n}`, `Дата=${p.date}`, `Сумма=${p.amount}`, `ПлательщикСчет=${account}`, 'ПлательщикИНН=0000000001', 'Плательщик1=ИП Заготовка',
    `ПолучательСчет=${p.account ?? '40702810000000000444'}`, `ПолучательИНН=${p.inn}`, `Получатель1=${p.name}`, `ДатаСписано=${p.date}`, 'НазначениеПлатежа=Заготовка', 'КонецДокумента']),
  'КонецФайла', ''].join('\r\n'));
const allLines = () => getDb().select().from(bankLines).orderBy(bankLines.date, bankLines.docNumber);
const lastDecision = async (lineId: Id) => (await getDb().select().from(bankLineDecisions).where(eq(bankLineDecisions.lineId, lineId)).orderBy(bankLineDecisions.id)).at(-1)!;
/** Остаток счёта по журналу: сумма `money_movements` места счёта. */
const balanceOf = async (accountId: Id, legalEntityId: Id): Promise<number> => {
  const placeId = await withTx((tx) => ensurePlace(tx, { kind: 'bank_account', refId: accountId, legalEntityId }, NOW));
  return Number((await getDb().execute(sql`select coalesce(sum(amount_delta), 0)::bigint as b from money_movements where place_id = ${placeId}`)).rows[0].b);
};
const supplierDebt = async (supplierId: Id): Promise<number> =>
  Number((await getDb().execute(sql`select coalesce(sum(amount_delta), 0)::bigint as s from supplier_debt_entries where supplier_id = ${supplierId}`)).rows[0].s);

beforeEach(async () => {
  await resetDb(); w = await makeWorld(); w.setNow(NOW);
  const [a1] = await getDb().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, LE.ip1));
  acc1 = { id: a1.id, number: a1.accountNumber };
});

describe('аудит: банк', () => {
  it('PAYBANK-1 списание на свой ИНН (счёт не заведён в ERP) остаётся на разнос: после разноса остаток счёта сходится с банком', async () => {
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'bank_account', refId: acc1.id, legalEntityId: LE.ip1 }, amount: 10_000_000, businessDate: '2026-11-30' }));
    must(await uploadStatement(w.ctx.chief, { format: '1c', bytes: statement(acc1.number,
      [{ n: '1', date: '03.12.2026', amount: '30000.00', name: 'ИП Заготовка (личный счёт)', inn: '000000000001', account: '40817810000000000777' }],
      { opening: '100000.00', totalIn: '0.00', totalOut: '30000.00', closing: '70000.00' }) }));
    const [line] = await allLines();
    const uploaded = await lastDecision(line.id);
    const post = await decideBankLine(w.ctx.chief, { lineId: line.id, decision: 'post', flow: 'founder_payout' });
    // банк: 100 000 − 30 000 = 70 000; строка ждёт бухгалтера, а не исключается молча без проводки
    expect({ uploaded: `${uploaded.status}/${uploaded.note ?? ''}`, post: code(post), balance: await balanceOf(acc1.id, LE.ip1) }).toEqual({ uploaded: 'to_sort/', post: 'OK', balance: 7_000_000 });
  });

  it.skip('PAYBANK-5 три разные комиссии одной выписки (разные номера документов) правило проводит все, «возможным дублем» они не считаются', async () => {
    must(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchInn: '7700000099', flow: 'bank_fee' }));
    must(await uploadStatement(w.ctx.chief, { format: '1c', bytes: statement(acc1.number, ['11', '12', '13'].map((n) => ({ n, date: '03.12.2026', amount: '50.00', name: 'Банк', inn: '7700000099' }))) }));
    const statuses: string[] = [];
    for (const l of await allLines()) statuses.push(`${l.docNumber}:${(await lastDecision(l.id)).status}`);
    expect(statuses).toEqual(['11:posted', '12:posted', '13:posted']);
    expect(await balanceOf(acc1.id, LE.ip1)).toBe(-15_000);
  });

  it('PAYBANK-4 неделя банка закрыта окончательно: отмена оплаченной заявки не меняет ни строку выписки, ни долг поставщику', async () => {
    w.setNow(new Date('2026-12-03T08:00:00Z'));
    const supplierId = w.suppliers.meatYard;
    must(await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: k(), supplierId, legalEntityId: LE.ip1, amount: 500_000, invoiceNumber: 'Н-1', dueDate: '2026-12-05' }));
    const req = must(await createPaymentRequest(w.ctx.purchaser, { idempotencyKey: k(), payeeName: 'ООО Мясо Заготовка', payeeInn: '7700000011', amount: 500_000, legalEntityId: LE.ip1,
      supplierId, purpose: 'Мясо', dueDate: '2026-12-05' }));
    must(await decidePaymentRequest(w.ctx.chief, { requestId: req.id, decision: 'approve' }));
    must(await markRequestSent(w.ctx.ipacc, { requestId: req.id }));
    w.setNow(NOW);
    must(await uploadStatement(w.ctx.chief, { format: '1c', bytes: statement(acc1.number, [{ n: '1', date: '03.12.2026', amount: '5000.00', name: 'ООО Мясо Заготовка', inn: '7700000011' }]) }));
    const [line] = await allLines();
    must(await decideBankLine(w.ctx.chief, { lineId: line.id, decision: 'confirm' }));
    expect(await supplierDebt(supplierId)).toBe(0);
    for (const le of [LE.ip1, LE.ip2, LE.ip3]) must(await closeBankWeek(w.ctx.chief, { weekStart: WEEK, legalEntityIds: [le] }));
    must(await closeBankWeek(w.ctx.chief, { weekStart: WEEK }));
    // контроль: обычные пути записи в закрытую неделю закрыты
    expect(code(await decideBankLine(w.ctx.chief, { lineId: line.id, decision: 'exclude' }))).not.toBe('OK');

    const cancelled = await cancelPaymentRequest(w.ctx.chief, { requestId: req.id, reason: 'Оплатили не туда' });

    const after = { cancel: code(cancelled), line: (await lastDecision(line.id)).status, debt: await supplierDebt(supplierId) };
    expect(after).toEqual({ cancel: 'CONFLICT money.err.periodClosed', line: 'posted', debt: 0 });
  });

  it('PAYBANK-9 CSV с запятой-разделителем и суммой «1234,56» без кавычек: в строке больше ячеек, чем колонок, — отказ файла с номером строки', () => {
    const read = (text: string) => {
      const file = readTable(new TextEncoder().encode(text));
      if (!file.ok) return { error: file.error.messageKey };
      const parsed = parseTableRows(file.data.rows, acc1.number, suggestMapping(file.data.headers, file.data.headerRow));
      return parsed.ok ? { lines: parsed.data.statement.lines.map((l) => [l.amount, l.name]) } : { error: parsed.error.messageKey, row: parsed.error.meta?.row };
    };
    // было: сумма 1 234,00 и контрагент «56» — без отказа
    expect(read('Дата,Сумма,Контрагент\r\n02.02.2026,-200,ООО Заготовка\r\n01.02.2026,1234,56,ООО Заготовка\r\n')).toEqual({ error: 'bank.err.tooManyCells', row: 3 });
    // хвостовой разделитель (пустая лишняя ячейка) — обычный файл банка, он читается
    expect(read('Дата;Сумма;Контрагент\r\n01.02.2026;1234,56;ООО Заготовка;\r\n')).toEqual({ lines: [[123_456, 'ООО Заготовка']] });
  });

  it('PAYBANK-10 одна выписка двумя запросами сразу (двойное нажатие): оба ответа — Result, второй — повтор, а не исключение', async () => {
    const bytes = statement(acc1.number, [{ n: '1', date: '03.12.2026', amount: '100.00', name: 'ООО Заготовка', inn: '7700000041' }]);
    const settled = await Promise.allSettled([1, 2, 3].map(() => uploadStatement(w.ctx.chief, { format: '1c', bytes })));
    const outcome = settled.map((s) => (s.status === 'fulfilled' ? code(s.value) : `исключение: ${String(((s.reason as Error).cause as Error | undefined)?.message ?? (s.reason as Error).message).slice(0, 90)}`));
    expect(outcome).toEqual(['OK', 'OK', 'OK']);
    expect((await allLines()).length).toBe(1);
  });

  it('PAYBANK-14 выписка 1С с несуществующей датой «31.02.2026»: файл отклонён с номером документа, а не принят строкой, которую нельзя разнести', async () => {
    const uploaded = await uploadStatement(w.ctx.chief, { format: '1c', bytes: statement(acc1.number, [{ n: '1', date: '31.02.2026', amount: '700.00', name: 'ООО Прочее', inn: '7700000033' }]) });
    expect({ upload: code(uploaded), lines: (await allLines()).map((l) => l.date) }).toEqual({ upload: 'VALIDATION bank.err.badDocument', lines: [] });
    expect(uploaded.ok ? null : uploaded.error.meta).toEqual({ number: '1' });
  });
});
