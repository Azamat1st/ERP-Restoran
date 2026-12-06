import { and, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, bankAccounts, bankLineDecisions, bankLines, bankStatements, employees, expenseArticles, incomeArticles, moneyMovements, paymentRequests } from '@/db/schema';
import { cancelPaymentRequest, getSupplierDebts, postOpeningSupplierDebt } from '@/domain/payables';
import { postOpeningBalance } from '@/domain/money';
import { makePayrollWorld } from '@/testkit/payrollWorld';
import { lastWeekOf, statementDueRows, statementMissingCheck } from './due';
import { decideBankLine, listBankLines, listBankRules, parse1CStatement, parse1CStatements, parseStatementXlsx, uploadStatement, listStatements, listStatementGaps, countBankLines, MAX_XLSX_ROWS, upsertBankRule, applyRules } from './index';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import type { Ctx } from '@/domain/platform/types';

// Файлы ниже — ЗАГОТОВКИ: синтетические выписки стандарта 1CClientBankExchange, реквизиты заведомо ненастоящие (M.7), не образцы Сбера и ПСБ.
let w: World;
const NOW = new Date('2026-12-07T08:00:00Z');
const k = () => crypto.randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => { if (!r.ok) throw new Error(`ожидался успех: ${r.error?.code} ${r.error?.messageKey}`); return r.data as T; };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const utf8 = (s: string) => new TextEncoder().encode(s);
const enc = (s: string, base: Record<string, number>) => Uint8Array.from([...s].map((ch) => base[ch] ?? ch.charCodeAt(0)));
const range = (from: string, to: string, base: number): [string, number][] => Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, i) => [String.fromCharCode(from.charCodeAt(0) + i), base + i]);
const CP1251 = Object.fromEntries([...range("А", "я", 0xc0), ["Ё", 0xa8], ["ё", 0xb8]]);
const CP866 = Object.fromEntries([...range("А", "п", 0x80), ...range("р", "я", 0xe0)]);

type Doc = { n: string; date: string; amount: string; out: boolean; name: string; inn: string; acc: string; purpose: string };
const stmt = (account: string, docs: Doc[], head: { opening: string; totalIn: string; totalOut: string; closing: string; from?: string; to?: string }, charset = 'Windows') => [
  '1CClientBankExchange', 'ВерсияФормата=1.03', `Кодировка=${charset}`, 'Отправитель=Заготовка', 'СекцияРасчСчет', `ДатаНачала=${head.from ?? '01.12.2026'}`, `ДатаКонца=${head.to ?? '07.12.2026'}`,
  `РасчСчет=${account}`, `НачальныйОстаток=${head.opening}`, `ВсегоПоступило=${head.totalIn}`, `ВсегоСписано=${head.totalOut}`, `КонечныйОстаток=${head.closing}`, 'КонецРасчСчет',
  ...docs.flatMap((d) => ['СекцияДокумент=Платежное поручение', `Номер=${d.n}`, `Дата=${d.date}`, `Сумма=${d.amount}`,
    `ПлательщикСчет=${d.out ? account : d.acc}`, `ПлательщикИНН=${d.out ? '0000000001' : d.inn}`, `Плательщик1=${d.out ? 'ИП Заготовка' : d.name}`,
    `ПолучательСчет=${d.out ? d.acc : account}`, `ПолучательИНН=${d.out ? d.inn : '0000000001'}`, `Получатель1=${d.out ? d.name : 'ИП Заготовка'}`,
    d.out ? `ДатаСписано=${d.date}` : `ДатаПоступило=${d.date}`, `НазначениеПлатежа=${d.purpose}`, 'КонецДокумента']),
  'КонецФайла', ''].join('\r\n');
const doc = (over: Partial<Doc> = {}): Doc => ({ n: '1', date: '03.12.2026', amount: '5000.00', out: true, name: 'ООО Мясо Заготовка', inn: '7700000011', acc: '40702810000000000001', purpose: 'Оплата за мясо', ...over });

let acc1: string; let acc1Id: string; let acc3: string;
beforeEach(async () => {
  await resetDb(); w = await makeWorld(); w.setNow(new Date('2026-12-07T08:00:00Z'));
  const accs = await getDb().select().from(bankAccounts);
  const a1 = accs.find((a) => a.legalEntityId === LE.ip1)!; const a3 = accs.find((a) => a.legalEntityId === LE.ip3)!;
  acc1 = a1.accountNumber; acc1Id = a1.id; acc3 = a3.accountNumber;
});
const up = (ctx: Ctx, text: Uint8Array | string, extra = {}) => uploadStatement(ctx, { bytes: typeof text === 'string' ? utf8(text) : text, format: '1c', ...extra });
const article = async () => (await getDb().select().from(expenseArticles).limit(1))[0].id;
const statusOf = async (id: string) => (await getDb().select().from(bankLineDecisions).where(eq(bankLineDecisions.lineId, id)).orderBy(bankLineDecisions.id)).at(-1)!;
const lines = async () => getDb().select().from(bankLines).orderBy(bankLines.date, bankLines.docNumber);
const openAcc1 = async () => must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: k(), place: { kind: 'bank_account', refId: acc1Id, legalEntityId: LE.ip1 }, amount: 10_000_000, businessDate: '2026-11-30' }));
const HEAD = { opening: '100000.00', totalIn: '0.00', totalOut: '5000.00', closing: '95000.00' };

describe('разбор 1С и xlsx', () => {
  it('разбирает счёт, период, остатки и направление строки (UTF-8)', () => {
    const r = must(parse1CStatement(utf8(stmt(acc1, [doc(), doc({ n: '2', out: false, amount: '1 200,50', name: 'ООО Покупатель', inn: '7700000022' })], { ...HEAD, totalIn: '1200.50', closing: '96200.50' }, 'UTF-8'))));
    expect([r.accountNumber, r.periodFrom, r.periodTo, r.opening, r.closing]).toEqual([acc1, '2026-12-01', '2026-12-07', 10_000_000, 9_620_050]);
    expect(r.lines.map((l) => [l.direction, l.amount, l.inn, l.name])).toEqual([['out', 500_000, '7700000011', 'ООО Мясо Заготовка'], ['in', 120_050, '7700000022', 'ООО Покупатель']]);
  });
  it('читает CP1251 и CP866 по строке «Кодировка=»', () => {
    const text = stmt(acc1, [doc()], HEAD);
    expect(must(parse1CStatement(enc(text, CP1251))).lines[0].name).toBe('ООО Мясо Заготовка');
    expect(must(parse1CStatement(enc(stmt(acc1, [doc()], HEAD, 'DOS'), CP866))).lines[0].purpose).toBe('Оплата за мясо');
  });
  it('файл с двумя счетами делится на две выписки; не выписка — отказ', () => {
    const two = stmt(acc1, [doc()], HEAD, 'UTF-8').replace('КонецФайла', ['СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026', `РасчСчет=${acc3}`, 'КонецРасчСчет', 'КонецФайла'].join('\r\n'));
    expect(must(parse1CStatements(utf8(two)))).toHaveLength(2);
    expect(code(parse1CStatement(utf8(two)))).toBe('VALIDATION');
    expect(code(parse1CStatement(utf8('просто текст')))).toBe('VALIDATION');
  });
  it('xlsx по шаблону ERP', async () => {
    const book = new ExcelJS.Workbook(); const ws = book.addWorksheet('Выписка');
    ws.addRow(['Дата', 'Номер', 'Приход', 'Расход', 'Контрагент', 'ИНН', 'Счёт контрагента', 'Назначение']);
    ws.addRow(['03.12.2026', '7', '', '1500,00', 'ООО Заготовка', '7700000011', '', 'Тест']); ws.addRow(['04.12.2026', '8', '300.25', '', 'ООО Заготовка 2', '', '', 'Приход']);
    const r = must(await parseStatementXlsx(new Uint8Array(await book.xlsx.writeBuffer()), acc1));
    expect(r.lines.map((l) => [l.direction, l.amount])).toEqual([['out', 150_000], ['in', 30_025]]);
    expect([r.periodFrom, r.periodTo]).toEqual(['2026-12-03', '2026-12-04']);
  });
});

describe('загрузка выписки', () => {
  it('ИП и счёт — по номеру; своя роль и ИП — да, чужая — отказ с номером, неизвестный счёт — отказ', async () => {
    expect(code(await up(w.ctx.ipacc, stmt(acc1, [doc()], HEAD, 'UTF-8')))).toBe('OK');
    const foreign = await up(w.ctx.ipacc2, stmt(acc1, [doc({ n: '9' })], HEAD, 'UTF-8'));
    expect([foreign.ok, !foreign.ok && foreign.error.messageKey, !foreign.ok && foreign.error.meta?.number]).toEqual([false, 'bank.err.accountUnknown', acc1]);
    expect(code(await up(w.ctx.chief, stmt('40702810999999999999', [doc()], HEAD, 'UTF-8')))).toBe('VALIDATION');
    expect(code(await up(w.ctx.rest1, stmt(acc1, [doc()], HEAD, 'UTF-8')))).toBe('FORBIDDEN');
    expect(await lines()).toHaveLength(1);
  });
  it('тот же файл — replayed, ничего не задваивается; пересечение выписок не задваивает строки', async () => {
    const text = stmt(acc1, [doc(), doc({ n: '2', amount: '700.00' })], { ...HEAD, totalOut: '5700.00', closing: '94300.00' }, 'UTF-8');
    const first = must(await up(w.ctx.ipacc, text));
    const again = must(await up(w.ctx.ipacc, text));
    expect([first.added, first.replayed, again.replayed, again.added]).toEqual([2, false, true, 0]);
    const overlap = must(await up(w.ctx.ipacc, stmt(acc1, [doc({ n: '2', amount: '700.00' }), doc({ n: '3', amount: '90.00' })], { ...HEAD, from: '03.12.2026', totalOut: '790.00', opening: '94300.00', closing: '93510.00' }, 'UTF-8')));
    expect([overlap.added, overlap.skipped]).toEqual([1, 1]);
    expect(await lines()).toHaveLength(3);
    expect(await getDb().select().from(bankStatements)).toHaveLength(2);
  });
  describe('одинаковые законные строки', () => {
    const fee = (n: string) => doc({ n, amount: '50.00', name: 'Банк Заготовка', inn: '', purpose: 'Комиссия за обслуживание' });
    const head = (out: string, closing: string, over = {}) => ({ ...HEAD, totalOut: out, closing, ...over });
    it('две комиссии по 50 ₽ в одном файле — две строки; тот же файл — replayed; пересекающийся с той же парой — 0 новых', async () => {
      const text = stmt(acc1, [fee(''), fee('')], head('100.00', '99900.00'), 'UTF-8');
      const first = must(await up(w.ctx.ipacc, text));
      expect([first.added, first.skipped]).toEqual([2, 0]);
      expect(await lines()).toHaveLength(2);
      expect(must(await up(w.ctx.ipacc, text)).replayed).toBe(true);
      const overlap = must(await up(w.ctx.ipacc, stmt(acc1, [fee(''), fee(''), doc({ n: '9', amount: '10.00' })], head('110.00', '99890.00', { from: '03.12.2026' }), 'UTF-8')));
      expect([overlap.added, overlap.skipped]).toEqual([1, 2]);
      expect(await lines()).toHaveLength(3);
    });
    it('xlsx без итогов: пара в одном файле — две строки, пересекающийся файл с парой — 0 новых', async () => {
      const book = async (rows: string[][]) => { const b = new ExcelJS.Workbook(); const ws = b.addWorksheet('Выписка'); ws.addRow(['Дата', 'Номер', 'Приход', 'Расход', 'Контрагент', 'ИНН', 'Счёт контрагента', 'Назначение']);
        rows.forEach((r) => ws.addRow(r)); return new Uint8Array(await b.xlsx.writeBuffer()); };
      const pair = ['03.12.2026', '', '', '50,00', 'Банк Заготовка', '', '', 'Комиссия'];
      const first = must(await uploadStatement(w.ctx.ipacc, { bytes: await book([pair, pair]), format: 'xlsx', accountId: acc1Id }));
      expect([first.added, first.replayed]).toEqual([2, false]);
      const overlap = must(await uploadStatement(w.ctx.ipacc, { bytes: await book([pair, pair, ['04.12.2026', '', '', '70,00', 'Банк Заготовка', '', '', 'Другая']]), format: 'xlsx', accountId: acc1Id }));
      expect([overlap.added, overlap.skipped]).toEqual([1, 2]);
      expect(await lines()).toHaveLength(3);
    });
  });
  it('пропуск дат между выписками возвращается как «Нет выписки за …»', async () => {
    must(await up(w.ctx.ipacc, stmt(acc1, [doc()], { ...HEAD, from: '01.12.2026', to: '07.12.2026' }, 'UTF-8')));
    const next = must(await up(w.ctx.ipacc, stmt(acc1, [doc({ n: '5', date: '20.12.2026' })], { ...HEAD, from: '15.12.2026', to: '21.12.2026' }, 'UTF-8')));
    expect(next.gaps).toEqual([{ from: '2026-12-08', to: '2026-12-14' }]);
  });
  it('баланс: сходится — тревоги нет; не сходится — разница суммой и тревога account_balance_mismatch', async () => {
    await openAcc1(); must(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchInn: '7700000011', flow: 'expense', articleId: await article() }));
    const ok1 = must(await up(w.ctx.ipacc, stmt(acc1, [doc()], HEAD, 'UTF-8')));
    expect(ok1.balanceDiff).toBe(0);
    const bad = must(await up(w.ctx.ipacc, stmt(acc1, [doc({ n: '6' })], { ...HEAD, from: '08.12.2026', to: '14.12.2026', closing: '94000.00' }, 'UTF-8')));
    expect(bad.balanceDiff).toBe(100_000);
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'account_balance_mismatch'))).toHaveLength(1);
  });
  it('пара между своими ИП — «Исключено», деньги не уходят в расходы; вторая сторона пары не двоит движение', async () => {
    const pairDoc = (out: boolean) => doc({ n: 'P1', amount: '2000.00', out, acc: out ? acc3 : acc1, name: 'ИП Заготовка 3', inn: '7700000099', purpose: 'Перевод между ИП' });
    must(await up(w.ctx.chief, stmt(acc1, [pairDoc(true)], { ...HEAD, totalOut: '2000.00', closing: '98000.00' }, 'UTF-8')));
    must(await up(w.ctx.chief, stmt(acc3, [{ ...pairDoc(false), acc: acc1 }], { ...HEAD, totalIn: '2000.00', totalOut: '0.00', closing: '102000.00' }, 'UTF-8')));
    const all = await lines();
    expect(await Promise.all(all.map(async (l) => (await statusOf(l.id)).status))).toEqual(['excluded', 'excluded']);
    const moves = await getDb().select().from(moneyMovements).where(eq(moneyMovements.flow, 'transfer'));
    expect(moves.reduce((s, m) => s + m.amountDelta, 0)).toBe(0);
    expect(moves).toHaveLength(2);
  });
});

describe('правила и решения', () => {
  it('правило → «Разнесено» и проводится расходом; повтор ключа правила — replayed; правило пишет журнал', async () => {
    const art = await article();
    const key = k();
    const rule = must(await upsertBankRule(w.ctx.ipacc, { idempotencyKey: key, matchInn: '7700000011', flow: 'expense', articleId: art }));
    expect(must(await upsertBankRule(w.ctx.ipacc, { idempotencyKey: key, matchInn: '7700000011', flow: 'expense', articleId: art })).replayed).toBe(true);
    expect(rule.id).toBeTruthy();
    must(await up(w.ctx.ipacc, stmt(acc1, [doc()], HEAD, 'UTF-8')));
    const [line] = await lines();
    expect((await statusOf(line.id)).status).toBe('posted');
    expect((await getDb().select().from(moneyMovements).where(eq(moneyMovements.flow, 'expense'))).map((m) => m.amountDelta)).toEqual([-500_000]);
    expect(must(await listBankRules(w.ctx.chief))).toHaveLength(1);
    expect(code(await upsertBankRule(w.ctx.rest1, { idempotencyKey: k(), matchInn: '7700000012', flow: 'expense', articleId: art }))).toBe('FORBIDDEN');
  });
  it('«Применить» проводит неразобранные строки по новому правилу', async () => {
    const art = await article();
    must(await up(w.ctx.ipacc, stmt(acc1, [doc()], HEAD, 'UTF-8')));
    const [line] = await lines(); expect((await statusOf(line.id)).status).toBe('to_sort');
    must(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchWords: 'мясо', flow: 'expense', articleId: art }));
    expect(must(await applyRules(w.ctx.ipacc)).applied).toBe(1);
    expect((await statusOf(line.id)).status).toBe('posted');
  });
  it('«Возможный дубль»: «Тот же» — один расход; «Разные» — два', async () => {
    const art = await article();
    must(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchInn: '7700000011', flow: 'expense', articleId: art }));
    const twin = stmt(acc1, [doc({ n: '1' }), doc({ n: '2' })], { ...HEAD, totalOut: '10000.00', closing: '90000.00' }, 'UTF-8');
    must(await up(w.ctx.ipacc, twin));
    const [a, b] = await lines();
    expect([(await statusOf(a.id)).status, (await statusOf(b.id)).status]).toEqual(['posted', 'possible_duplicate']);
    expect(code(await decideBankLine(w.ctx.ipacc2, { lineId: b.id, decision: 'same' }))).toBe('FORBIDDEN');
    must(await decideBankLine(w.ctx.ipacc, { lineId: b.id, decision: 'same' }));
    expect((await getDb().select().from(moneyMovements).where(eq(moneyMovements.flow, 'expense')))).toHaveLength(1);
    // второй вариант в другой выписке: «Разные» проводит оба
    await resetDb(); w = await makeWorld(); w.setNow(new Date('2026-12-07T08:00:00Z'));
    const art2 = await article(); const accs = await getDb().select().from(bankAccounts); const n1 = accs.find((x) => x.legalEntityId === LE.ip1)!.accountNumber;
    must(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchInn: '7700000011', flow: 'expense', articleId: art2 }));
    must(await up(w.ctx.ipacc, stmt(n1, [doc({ n: '1' }), doc({ n: '2' })], { ...HEAD, totalOut: '10000.00', closing: '90000.00' }, 'UTF-8')));
    const [, dup] = await lines();
    must(await decideBankLine(w.ctx.ipacc, { lineId: dup.id, decision: 'different' }));
    expect((await statusOf(dup.id)).status).toBe('posted');
    expect((await getDb().select().from(moneyMovements).where(eq(moneyMovements.flow, 'expense')))).toHaveLength(2);
  });
  it('ручное решение: статья нужна; платёж без заявки даёт тревогу, налог — нет', async () => {
    must(await up(w.ctx.ipacc, stmt(acc1, [doc({ n: '1' }), doc({ n: '2', amount: '300.00', inn: '7700000044', purpose: 'Налог УСН' })], { ...HEAD, totalOut: '5300.00', closing: '94700.00' }, 'UTF-8')));
    const [a, b] = await lines();
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: a.id, decision: 'post', flow: 'expense' }))).toBe('VALIDATION');
    must(await decideBankLine(w.ctx.ipacc, { lineId: a.id, decision: 'post', flow: 'expense', articleId: await article(), saveRule: true }));
    must(await decideBankLine(w.ctx.ipacc, { lineId: b.id, decision: 'post', flow: 'tax_other', articleId: null }));
    expect((await getDb().select().from(alerts).where(eq(alerts.type, 'payment_without_request'))).map((x) => x.dedupeKey)).toEqual([`payment_without_request:${a.id}`]);
    expect(must(await listBankRules(w.ctx.chief))).toHaveLength(1);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: a.id, decision: 'exclude' }))).toBe('CONFLICT');
  });
});

describe('связь с заявкой (M-51) и три пункта «Из ревью 20»', () => {
  const makeRequest = async (over: Partial<typeof paymentRequests.$inferInsert> = {}) => {
    const art = await article();
    const [r] = await getDb().insert(paymentRequests).values({ number: `Т-${k().slice(0, 6)}`, status: 'sent', payeeName: 'ООО Мясо Заготовка', payeeInn: '7700000011', amount: 500_000, legalEntityId: LE.ip1,
      articleId: art, purpose: 'Мясо', dueDate: '2026-12-05', idempotencyKey: k(), authorUserId: w.ctx.chief.actor.userId, sentAt: NOW, createdAt: NOW, ...over }).returning();
    return r;
  };
  const uploadOne = async (d: Partial<Doc> = {}) => { must(await up(w.ctx.ipacc, stmt(acc1, [doc(d)], HEAD, 'UTF-8'))); return (await lines())[0]; };

  it('сверка пройдена: строка предложена, подтверждение гасит заявку, платёжного алерта нет', async () => {
    const req = await makeRequest(); const line = await uploadOne();
    const d = await statusOf(line.id);
    expect([d.status, (d.links as { requestId: string }).requestId]).toEqual(['suggested', req.id]);
    must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'confirm' }));
    const [paid] = await getDb().select().from(paymentRequests).where(eq(paymentRequests.id, req.id));
    expect([paid.status, paid.paidLineId]).toEqual(['paid', line.id]);
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'payment_without_request'))).toHaveLength(0);
  });
  it.each([
    ['сумма', { amount: '5000.01' }, {}],
    ['ИНН', { inn: '7700000099' }, {}],
    ['получатель', { name: 'ООО Совсем Другой', inn: '' }, { payeeInn: null }],
  ])('мутация сверки: не совпадает %s — заявка не оплачивается, строка остаётся несопоставленной', async (_n, lineOver, reqOver) => {
    const req = await makeRequest(reqOver); const line = await uploadOne(lineOver as Partial<Doc>);
    const res = await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow: 'debt_payment', links: { requestId: req.id } });
    expect(code(res)).toBe('VALIDATION');
    expect((await getDb().select().from(paymentRequests).where(eq(paymentRequests.id, req.id)))[0].status).toBe('sent');
    expect(['to_sort', 'suggested']).toContain((await statusOf(line.id)).status);
    expect((await getDb().select().from(moneyMovements).where(eq(moneyMovements.sourceId, line.id)))).toHaveLength(0);
  });
  it('заявка, отменённая из sent, не гасится молча: тревога «платёж без заявки», выбор вручную — отказ', async () => {
    const req = await makeRequest();
    must(await cancelPaymentRequest(w.ctx.chief, { requestId: req.id, reason: 'Отменили заранее' }));
    const line = await uploadOne();
    expect((await statusOf(line.id)).status).toBe('to_sort');
    const al = await getDb().select().from(alerts).where(eq(alerts.type, 'payment_without_request'));
    expect(al.map((x) => x.dedupeKey)).toEqual([`payment_without_request:${line.id}`]);
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow: 'debt_payment', links: { requestId: req.id } }))).toBe('CONFLICT');
    expect((await getDb().select().from(paymentRequests).where(eq(paymentRequests.id, req.id)))[0].status).toBe('cancelled');
  });
  it('отмена оплаченной заявки откатывает долг и снимает связь строки: строка снова к разносу', async () => {
    const [sup] = await getDb().select().from((await import('@/db/schema')).suppliers).limit(1);
    must(await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: k(), supplierId: sup.id, legalEntityId: LE.ip1, amount: 500_000, invoiceNumber: 'Н-1', dueDate: '2026-12-05' }));
    const req = await makeRequest({ supplierId: sup.id });
    const line = await uploadOne();
    must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'confirm' }));
    expect((await getSupplierDebts(w.ctx.chief, { supplierId: sup.id }) as { ok: true; data: { total?: number } }).ok).toBe(true);
    must(await cancelPaymentRequest(w.ctx.chief, { requestId: req.id, reason: 'Оплатили не туда' }));
    const after = await statusOf(line.id);
    expect(after.status).toBe('to_sort');
    expect((after.links as { releasedRequest?: boolean }).releasedRequest).toBe(true);
    expect((await getDb().select().from(paymentRequests).where(eq(paymentRequests.id, req.id)))[0].status).toBe('cancelled');
    // строку можно разнести заново: прежние движения обращаются, новое проведено один раз
    must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow: 'expense', articleId: await article() }));
    const net = (await getDb().select().from(moneyMovements).where(and(eq(moneyMovements.sourceId, line.id)))).reduce((s, m) => s + m.amountDelta, 0);
    expect(net).toBe(-500_000);
    expect(must(await listBankLines(w.ctx.ipacc, { legalEntityId: LE.ip1 })).map((l) => l.status)).toEqual(['posted']);
  });
  it('живая заявка побеждает правило разноса: строка «Предложено» с заявкой, а не расход по правилу', async () => {
    const req = await makeRequest();
    must(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchInn: '7700000011', flow: 'expense', articleId: await article() }));
    const line = await uploadOne();
    const d = await statusOf(line.id);
    expect([d.status, (d.links as { requestId: string }).requestId]).toEqual(['suggested', req.id]);
    expect(await getDb().select().from(moneyMovements).where(eq(moneyMovements.sourceId, line.id))).toHaveLength(0);
  });
  it('две подходящие заявки: предложены обе, подтверждение выбранной гасит именно её', async () => {
    const first = await makeRequest(); const second = await makeRequest({ number: 'Т-ВТОРАЯ' });
    const line = await uploadOne();
    expect(((await statusOf(line.id)).links as { candidateRequestIds: string[] }).candidateRequestIds.sort()).toEqual([first.id, second.id].sort());
    must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'confirm', links: { requestId: second.id } }));
    expect((await getDb().select().from(paymentRequests).where(eq(paymentRequests.id, second.id)))[0].status).toBe('paid');
    expect((await getDb().select().from(paymentRequests).where(eq(paymentRequests.id, first.id)))[0].status).toBe('sent');
  });
  it('отмена оплаченной заявки не возвращает деньги в банк; строка, снова проведённая как оплата долга, закрывает долг заново', async () => {
    const [sup] = await getDb().select().from((await import('@/db/schema')).suppliers).limit(1);
    must(await postOpeningSupplierDebt(w.ctx.chief, { idempotencyKey: k(), supplierId: sup.id, legalEntityId: LE.ip1, amount: 500_000, invoiceNumber: 'Н-2', dueDate: '2026-12-05' }));
    const req = await makeRequest({ supplierId: sup.id });
    const line = await uploadOne();
    const remaining = async () => must(await getSupplierDebts(w.ctx.chief, { supplierId: sup.id })).totals.debt;
    must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'confirm' }));
    expect(await remaining()).toBe(0);
    must(await cancelPaymentRequest(w.ctx.chief, { requestId: req.id, reason: 'Оплатили не туда' }));
    expect(await remaining()).toBe(500_000);
    const bankNet = async () => (await getDb().select().from(moneyMovements).where(eq(moneyMovements.sourceId, line.id))).reduce((t, m) => t + m.amountDelta, 0);
    expect(await bankNet()).toBe(-500_000);
    must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow: 'debt_payment', links: { supplierId: sup.id } }));
    expect(await remaining()).toBe(0);
    expect(await bankNet()).toBe(-500_000);
  });
});

describe('статьи дохода, аванс с карты, сходимость с ERP, недельная выписка', () => {
  const incomeArticle = async () => (await getDb().select().from(incomeArticles).limit(1))[0].id;
  const inDoc = (over: Partial<Doc> = {}) => doc({ n: 'I1', out: false, amount: '3000.00', name: 'ООО САЛОМ Заготовка', inn: '7700000077', purpose: 'Оплата', ...over });
  const HEAD_IN = { opening: '100000.00', totalIn: '3000.00', totalOut: '0.00', closing: '103000.00' };

  it('поступление: правило со статьёй дохода → «Разнесено», движение со статьёй; ручное — без статьи VALIDATION', async () => {
    const inc = await incomeArticle();
    expect(code(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchInn: '7700000077', flow: 'other_income' }))).toBe('VALIDATION');
    must(await upsertBankRule(w.ctx.chief, { idempotencyKey: k(), matchInn: '7700000077', flow: 'other_income', incomeArticleId: inc }));
    must(await up(w.ctx.ipacc, stmt(acc1, [inDoc(), inDoc({ n: 'I2', inn: '7700000078', amount: '1.00' })], { ...HEAD_IN, totalIn: '3001.00', closing: '103001.00' }, 'UTF-8')));
    const [a, b] = await lines();
    const first = (await lines()).find((l) => l.docNumber === 'I1')!; const second = (await lines()).find((l) => l.docNumber === 'I2')!;
    expect([a, b]).toHaveLength(2);
    expect((await statusOf(first.id)).status).toBe('posted');
    const mv = await getDb().select().from(moneyMovements).where(and(eq(moneyMovements.sourceId, first.id), eq(moneyMovements.flow, 'other_income')));
    expect(mv.map((m) => [m.amountDelta, m.articleId])).toEqual([[300_000, inc]]);
    expect((await statusOf(second.id)).status).toBe('to_sort');
    expect(code(await decideBankLine(w.ctx.ipacc, { lineId: second.id, decision: 'post', flow: 'other_income' }))).toBe('VALIDATION');
    must(await decideBankLine(w.ctx.ipacc, { lineId: second.id, decision: 'post', flow: 'other_income', incomeArticleId: inc }));
    expect((await statusOf(second.id)).incomeArticleId).toBe(inc);
  });

  it('аванс с карты: только официальному сотруднику своего ИП', async () => {
    const pw = await makePayrollWorld(w);
    await getDb().update(employees).set({ employerLegalEntityId: LE.ip1 }).where(eq(employees.id, pw.unofficial)); // неофициальный, но тот же ИП: отказ именно за «неофициальный»
    must(await up(w.ctx.ipacc, stmt(acc1, [doc({ n: 'A1', amount: '1000.00', name: 'Сотрудник', inn: '', purpose: 'Аванс' })], { ...HEAD, totalOut: '1000.00', closing: '99000.00' }, 'UTF-8')));
    const [line] = await lines();
    const adv = (employeeId: string) => decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow: 'salary_advance', links: { employeeId } });
    const unofficial = await adv(pw.unofficial); const foreign = await adv(pw.ip3Official);
    expect([code(unofficial), !unofficial.ok && unofficial.error.messageKey, code(foreign)]).toEqual(['VALIDATION', 'bank.err.advanceOfficialOnly', 'VALIDATION']);
    expect(await getDb().select().from(moneyMovements).where(eq(moneyMovements.sourceId, line.id))).toHaveLength(0);
    expect(code(await adv(pw.official))).toBe('OK');
    expect((await statusOf(line.id)).status).toBe('posted');
  });

  it('остаток ERP ≠ конечному остатку банка → тревога с разницей; разнесли строку — тревога гаснет', async () => {
    await openAcc1();
    must(await up(w.ctx.ipacc, stmt(acc1, [doc()], HEAD, 'UTF-8')));
    const [open] = await getDb().select().from(alerts).where(eq(alerts.type, 'account_balance_mismatch'));
    expect([open.status, (open.data as { diff: number; erpDiff: number }).diff, (open.data as { erpDiff: number }).erpDiff]).toEqual(['open', 0, -500_000]);
    const [line] = await lines();
    must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow: 'expense', articleId: await article() }));
    const [after] = await getDb().select().from(alerts).where(eq(alerts.type, 'account_balance_mismatch'));
    expect(after.status).toBe('auto_closed');
  });

  it('чужая роль и чужой ИП — FORBIDDEN для decideBankLine и applyRules', async () => {
    must(await up(w.ctx.ipacc, stmt(acc1, [doc()], HEAD, 'UTF-8')));
    const [line] = await lines();
    expect(code(await decideBankLine(w.ctx.rest1, { lineId: line.id, decision: 'exclude' }))).toBe('FORBIDDEN');
    expect(code(await decideBankLine(w.ctx.ipacc2, { lineId: line.id, decision: 'exclude' }))).toBe('FORBIDDEN');
    expect(code(await applyRules(w.ctx.rest1))).toBe('FORBIDDEN');
    expect(code(await applyRules(w.ctx.ipacc2, { legalEntityId: LE.ip1 }))).toBe('FORBIDDEN');
    expect((await statusOf(line.id)).status).toBe('to_sort');
  });

  it('неделя без выписки: задача только своему бух. по ИП, красная после срока, тревога гл. бухгалтеру; загрузка гасит оба', async () => {
    expect(lastWeekOf('2026-12-07')).toEqual({ weekStart: '2026-11-30', weekEnd: '2026-12-06' });
    expect(lastWeekOf('2026-12-06')).toEqual({ weekStart: '2026-11-23', weekEnd: '2026-11-29' });
    const at = (iso: string) => ({ ...w.ctx.ipacc, now: new Date(iso) });
    const mine = await statementDueRows(at('2026-12-07T08:00:00Z'));
    expect(mine.map((r) => [r.href, r.overdue]).sort()).toEqual([['/ip/accounts', false], ['/ip/accounts', false]]);
    expect(mine.map((r) => r.titleValues?.last4)).toContain(acc1.slice(-4));
    expect((await statementDueRows(at('2026-12-09T08:00:00Z')))[0].overdue).toBe(true);
    expect(await statementDueRows({ ...w.ctx.chief, now: NOW })).toEqual([]);
    const other = await statementDueRows({ ...w.ctx.ipacc2, now: NOW });
    expect(other.map((r) => r.titleValues?.last4)).toEqual([acc3.slice(-4)]);
    await statementMissingCheck({ now: new Date('2026-12-07T08:00:00Z') });
    expect(await getDb().select().from(alerts).where(eq(alerts.type, 'statement_missing'))).toHaveLength(0);
    await statementMissingCheck({ now: new Date('2026-12-09T08:00:00Z') });
    const raised = await getDb().select().from(alerts).where(eq(alerts.type, 'statement_missing'));
    expect(raised.every((x) => x.status === 'open' && x.dedupeKey.endsWith(':2026-11-30'))).toBe(true);
    expect(raised.length).toBeGreaterThanOrEqual(1);
    must(await up(w.ctx.ipacc, stmt(acc1, [doc()], HEAD, 'UTF-8')));
    expect((await statementDueRows(at('2026-12-09T08:00:00Z'))).map((r) => r.titleValues?.last4)).not.toContain(acc1.slice(-4));
    const closed = await getDb().select().from(alerts).where(and(eq(alerts.type, 'statement_missing'), eq(alerts.status, 'auto_closed')));
    expect(closed.map((x) => x.dedupeKey)).toEqual([`statement_missing:${acc1Id}:2026-11-30`]);
  });
});

describe('область бухгалтера по ИП в чтении и предел xlsx', () => {
  it('у бух. по ИП свои строки видны при множестве чужих: фильтр по ИП — до limit', async () => {
    must(await up(w.ctx.ipacc, stmt(acc1, [doc()], HEAD, 'UTF-8')));
    const [acc3Row] = await getDb().select().from(bankAccounts).where(eq(bankAccounts.accountNumber, acc3));
    const own = (await lines())[0];
    await getDb().insert(bankLines).values(Array.from({ length: 5 }, (_, i) => ({ statementId: own.statementId, bankAccountId: acc3Row.id, legalEntityId: acc3Row.legalEntityId, lineHash: `foreign-${i}`, date: '2026-12-06',
      direction: 'out' as const, amount: 100 + i, createdAt: NOW })));
    const foreign = await getDb().select().from(bankLines).where(eq(bankLines.bankAccountId, acc3Row.id));
    for (const f of foreign) await getDb().insert(bankLineDecisions).values({ lineId: f.id, status: 'to_sort', revision: 0, decidedBy: w.ctx.chief.actor.userId, at: NOW });
    const seen = must(await listBankLines(w.ctx.ipacc, { limit: 2 }));
    expect(seen.map((l) => l.legalEntityId)).toEqual([LE.ip1]);
    expect(must(await listBankLines(w.ctx.chief, { limit: 2 }))).toHaveLength(2);
    expect(must(await listStatements(w.ctx.ipacc)).map((x) => x.legalEntityId)).toEqual([LE.ip1]);
  });
  it('xlsx длиннее предела отказывает до разбора строк', async () => {
    const b = new ExcelJS.Workbook(); const ws = b.addWorksheet('Выписка');
    ws.addRow(['Дата', 'Номер', 'Приход', 'Расход', 'Контрагент', 'ИНН', 'Счёт контрагента', 'Назначение']);
    for (let i = 0; i < MAX_XLSX_ROWS + 2; i += 1) ws.addRow(['03.12.2026', String(i), '', '1,00', 'Банк', '', '', 'x']);
    const res = await uploadStatement(w.ctx.ipacc, { bytes: new Uint8Array(await b.xlsx.writeBuffer()), format: 'xlsx', accountId: acc1Id });
    expect([res.ok, !res.ok && res.error.messageKey]).toEqual([false, 'bank.err.tooManyRows']);
    expect(await lines()).toHaveLength(0);
  });
});

describe('чтение для экрана: счётчики статусов, причины, пропуски выписок', () => {
  it('счётчики по пяти статусам, причина «Исключено», «Нет выписки за …» списком', async () => {
    must(await up(w.ctx.ipacc, stmt(acc1, [doc(), doc({ n: '2', amount: '700.00' })], { ...HEAD, totalOut: '5700.00', closing: '94300.00' }, 'UTF-8')));
    must(await up(w.ctx.ipacc, stmt(acc1, [doc({ n: '5', date: '20.12.2026' })], { ...HEAD, from: '15.12.2026', to: '21.12.2026' }, 'UTF-8')));
    const [first] = await lines();
    must(await decideBankLine(w.ctx.ipacc, { lineId: first.id, decision: 'exclude' }));
    expect(must(await countBankLines(w.ctx.ipacc))).toEqual({ posted: 0, suggested: 0, to_sort: 2, possible_duplicate: 0, excluded: 1 });
    expect(must(await countBankLines(w.ctx.ipacc2))).toEqual({ posted: 0, suggested: 0, to_sort: 0, possible_duplicate: 0, excluded: 0 });
    expect(must(await listBankLines(w.ctx.ipacc, { statuses: ['excluded'] })).map((l) => l.note)).toEqual(['manual']);
    expect(must(await listStatementGaps(w.ctx.ipacc)).map((g) => [g.from, g.to])).toEqual([['2026-12-08', '2026-12-14']]);
    expect(code(await countBankLines(w.ctx.rest1))).toBe('FORBIDDEN');
  });
});

describe('автопара при загрузке: право автора на ИП парного счёта (таск 35)', () => {
  const pairDoc = (acc: string) => doc({ n: 'P2', amount: '2000.00', out: true, acc, name: 'ИП Заготовка', inn: '7700000099', purpose: 'Перевод между ИП' });
  const HEAD2 = { ...HEAD, totalOut: '2000.00', closing: '98000.00' };
  it('бух. по ИП загружает файл со счётом пары чужого ИП: строка в «Разобрать», движений на чужой счёт нет, загрузка не отказывает', async () => {
    must(await up(w.ctx.ipacc, stmt(acc1, [pairDoc(acc3)], HEAD2, 'UTF-8')));
    const [line] = await lines();
    expect((await statusOf(line.id)).status).toBe('to_sort');
    expect(await getDb().select().from(moneyMovements).where(eq(moneyMovements.flow, 'transfer'))).toHaveLength(0);
  });
  it('пара на счёт своего другого ИП — автоперевод как раньше', async () => {
    const acc2 = (await getDb().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, LE.ip2)))[0].accountNumber;
    must(await up(w.ctx.ipacc, stmt(acc1, [pairDoc(acc2)], HEAD2, 'UTF-8')));
    const [line] = await lines();
    expect((await statusOf(line.id)).status).toBe('excluded');
    expect(await getDb().select().from(moneyMovements).where(eq(moneyMovements.flow, 'transfer'))).toHaveLength(2);
  });
});

describe('ручной перевод между счетами: право на ИП пары (таск 35, ревью 23)', () => {
  const unsorted = async () => {
    must(await up(w.ctx.ipacc, stmt(acc1, [doc()], HEAD, 'UTF-8')));
    const [line] = await lines();
    expect((await statusOf(line.id)).status).toBe('to_sort');
    return line.id;
  };
  const accountOf = async (le: string) => (await getDb().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, le)))[0].id;
  const transferTo = (ctx: Ctx, lineId: string, pairAccountId: string) => decideBankLine(ctx, { lineId, decision: 'post', flow: 'transfer', links: { pairAccountId } });

  it('бух. по ИП: на счёт своего другого ИП — проводится; на счёт чужого ИП — FORBIDDEN, движений нет', async () => {
    const lineId = await unsorted();
    expect(code(await transferTo(w.ctx.ipacc, lineId, await accountOf(LE.ip3)))).toBe('FORBIDDEN');
    expect(await getDb().select().from(moneyMovements).where(eq(moneyMovements.flow, 'transfer'))).toHaveLength(0);
    expect((await statusOf(lineId)).status).toBe('to_sort');
    expect(code(await transferTo(w.ctx.ipacc, lineId, await accountOf(LE.ip2)))).toBe('OK');
    expect(await getDb().select().from(moneyMovements).where(eq(moneyMovements.flow, 'transfer'))).toHaveLength(2);
  });

  it('учредитель и гл. бухгалтер переводят на счёт любого ИП', async () => {
    const lineId = await unsorted();
    expect(code(await transferTo(w.ctx.chief, lineId, await accountOf(LE.ip3)))).toBe('OK');
  });
});
