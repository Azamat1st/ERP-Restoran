import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, bankLineDecisions, bankLines, employees, moneyMovements, officialPayRows, payrollPayouts, payrollSheetLines, payrollSheets } from '@/db/schema';
import { decideBankLine, uploadStatement } from '@/domain/bank';
import { exportReport, runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { recordTimesheet } from '../timesheet';
import { getPayrollScreen } from '../sheet';
import { getOfficialMonth, importOfficialPay, parseOfficialPayFile, reclassifyAsCardAdvance, resolveOfficialRow, officialTemplateBytes } from './index';

let w: World; let pw: PayrollWorld;
const MONTH = '2026-12';
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => { if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`); return r.data; };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const INN = '770000001234';

// ExcelJS пишет в файл время создания с точностью до секунды: один и тот же «файл» на границе секунды дал бы разные байты и другой sha256 («повтор А» стал бы новым файлом). Поэтому байты одного содержимого собираются один раз.
const bookCache = new Map<string, Promise<Uint8Array>>();
function book(rows: (string | number)[][]): Promise<Uint8Array> {
  const key = JSON.stringify(rows);
  const cached = bookCache.get(key);
  if (cached) return cached;
  const built = (async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('1С');
    ws.addRow(['ФИО', 'ИНН сотрудника', 'На карту', 'НДФЛ', 'Взносы']); rows.forEach((r) => ws.addRow(r));
    return new Uint8Array(await wb.xlsx.writeBuffer());
  })();
  bookCache.set(key, built);
  return built;
}
const sample = () => book([['[демо] Сотрудник официальный', INN, '8000,00', '1200,00', '2400,00'], ['Иванов Пётр Неизвестный', '', '5000.00', '', ''], ['Иванов Пётр Неизвестный', '', '5000.00', '', '']].slice(0, 2));
const importIp1 = async (bytes: Uint8Array, ctx = w.ctx.ipacc) => importOfficialPay(ctx, { bytes, legalEntityId: LE.ip1, month: MONTH, fileName: 'zp.xlsx' });
const sheetRow = async (ctx: World['ctx'][keyof World['ctx']], id: string) => {
  const s = must(await getPayrollScreen(ctx, { month: MONTH }));
  return s.rows.find((r) => r.employeeId === id) as Record<string, unknown> | undefined;
};
const stmt = (account: string, docs: { n: string; amount: string; purpose: string }[]) => ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026',
  `РасчСчет=${account}`, 'НачальныйОстаток=100000.00', 'ВсегоПоступило=0.00', `ВсегоСписано=${docs.reduce((s, d) => s + Number(d.amount), 0).toFixed(2)}`, 'КонечныйОстаток=0.00', 'КонецРасчСчет',
  ...docs.flatMap((d) => ['СекцияДокумент=Платежное поручение', `Номер=${d.n}`, 'Дата=03.12.2026', `Сумма=${d.amount}`, `ПлательщикСчет=${account}`, 'ПлательщикИНН=0000000001', 'Плательщик1=ИП Заготовка',
    'ПолучательСчет=40702810000000000009', 'ПолучательИНН=7700000099', 'Получатель1=Банк Заготовка', 'ДатаСписано=03.12.2026', `НазначениеПлатежа=${d.purpose}`, 'КонецДокумента']), 'КонецФайла', ''].join('\r\n');

beforeEach(async () => {
  await resetDb(); w = await makeWorld(); w.setNow(new Date('2026-12-20T07:00:00Z')); pw = await makePayrollWorld(w);
  await getDb().update(employees).set({ inn: INN }).where(eq(employees.id, pw.official));
});

describe('файл 1С: разбор', () => {
  it('ошибки строк — списком с номером строки и колонкой, хорошие строки не теряются', async () => {
    const r = must(await parseOfficialPayFile('erp_template', await book([['', '12', 'abc', '', ''], ['Петров П.', '', '100,50', '', '']])));
    expect(r.errors.map((e) => [e.row, e.column, e.messageKey])).toEqual([
      [2, 'ФИО', 'payroll.official.err.nameRequired'], [2, 'ИНН сотрудника', 'payroll.official.err.innInvalid'], [2, 'На карту', 'payroll.official.err.amountInvalid']]);
    expect(r.lines).toEqual([{ rowNo: 3, fullName: 'Петров П.', inn: null, card: 10050, ndfl: 0, contributions: 0 }]);
  });
  it('чужие заголовки и шаблон-заготовка', async () => {
    const wrong = await parseOfficialPayFile('erp_template', await book([]).then(async () => { const wb = new ExcelJS.Workbook(); wb.addWorksheet('x').addRow(['a']); return new Uint8Array(await wb.xlsx.writeBuffer()); }));
    expect(wrong.ok ? 'OK' : wrong.error.messageKey).toBe('payroll.official.err.headers');
    const tpl = must(await parseOfficialPayFile('erp_template', await officialTemplateBytes()));
    expect(tpl.lines[0].fullName).toContain('[демо]');
  });
  it('файл с ошибками строк не принимается, ошибки — в meta', async () => {
    const r = await importIp1(await book([['', '', '1', '', '']]));
    expect([code(r), !r.ok && r.error.messageKey]).toEqual(['VALIDATION', 'payroll.official.err.rows']);
  });
});

describe('импорт и «разобрать»', () => {
  it('сопоставляет по ИНН, ФИО-дубль и неизвестного оставляет «разобрать»; повтор файла — replayed; чужое ИП — FORBIDDEN', async () => {
    const r = must(await importIp1(await sample()));
    expect([r.rows, r.matched, r.unmatched]).toEqual([2, 1, 1]);
    const again = await importIp1(await sample());
    expect(again.ok && again.replayed).toBe(true);
    expect(code(await importIp1(await sample(), w.ctx.ipacc2))).toBe('FORBIDDEN');
    expect(code(await importIp1(await sample(), w.ctx.cashman))).toBe('FORBIDDEN');
    const month = must(await getOfficialMonth(w.ctx.ipacc, { month: MONTH }));
    expect([month.matched, month.unmatched, month.cardTotal, month.unmatchedRows[0].fullName]).toEqual([1, 1, 800_000, 'Иванов Пётр Неизвестный']);
    expect(code(await getOfficialMonth(w.ctx.ipacc2, { month: MONTH, legalEntityId: LE.ip1 }))).toBe('FORBIDDEN');
    expect(must(await getOfficialMonth(w.ctx.ipacc2, { month: MONTH })).unmatchedRows).toEqual([]);
  });
  it('«разобрать»: привязка один раз, чужое ИП и неофициальный — отказ', async () => {
    must(await importIp1(await sample()));
    const row = must(await getOfficialMonth(w.ctx.ipacc, { month: MONTH })).unmatchedRows[0];
    expect(code(await resolveOfficialRow(w.ctx.ipacc2, { rowId: row.rowId, employeeId: pw.official }))).toBe('FORBIDDEN');
    expect(code(await resolveOfficialRow(w.ctx.ipacc, { rowId: row.rowId, employeeId: pw.unofficial }))).toBe('VALIDATION');
    expect(code(await resolveOfficialRow(w.ctx.ipacc, { rowId: row.rowId, employeeId: pw.official }))).toBe('OK');
    const same = await resolveOfficialRow(w.ctx.ipacc, { rowId: row.rowId, employeeId: pw.official });
    expect(same.ok && same.replayed).toBe(true);
    expect(code(await resolveOfficialRow(w.ctx.ipacc, { rowId: row.rowId, employeeId: pw.ip3Official }))).toBe('CONFLICT');
  });
});

describe('ведомость', () => {
  it('«на карту» из файла, «наличными» = на руки − на карту; бух. по ИП не видит наличную часть', async () => {
    for (let d = 1; d <= 10; d += 1) must(await recordTimesheet(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, workDate: `2026-12-${String(d).padStart(2, '0')}`, entries: [{ employeeId: pw.official, shifts: 1, hours: 8 }] }));
    expect((await sheetRow(w.ctx.chief, pw.official))?.cardPlanned).toBe(0);
    must(await importIp1(await sample()));
    const full = (await sheetRow(w.ctx.chief, pw.official))!;
    expect(full.accrued).toBeGreaterThan(800_000);
    expect([full.cardPlanned, full.cashPart]).toEqual([800_000, (full.accrued as number) - 800_000]);
    const official = (await sheetRow(w.ctx.ipacc, pw.official))!;
    expect(official.cardPlanned).toBe(800_000);
    expect(['cashPart', 'accrued', 'toPay', 'advances', 'rateLabel'].filter((k) => k in official)).toEqual([]);
    expect(await sheetRow(w.ctx.ipacc2, pw.official)).toBeUndefined();
    // новый файл за месяц заменяет прежний (позже по времени)
    w.setNow(new Date('2026-12-20T07:05:00Z'));
    must(await importIp1(await book([['[демо] Сотрудник официальный', INN, '9000.00', '', '']])));
    expect((await sheetRow(w.ctx.chief, pw.official))?.cardPlanned).toBe(900_000);
  });
});

describe('аванс с карты и переучёт', () => {
  const lineOf = async (flow: 'salary_payout' | 'salary_advance' | 'expense' = 'salary_payout') => {
    const acc = (await getDb().select().from(bankAccounts)).find((a) => a.legalEntityId === LE.ip1)!;
    must(await uploadStatement(w.ctx.ipacc, { bytes: new TextEncoder().encode(stmt(acc.accountNumber, [{ n: 'Z1', amount: '3000.00', purpose: 'Зарплата' }])), format: '1c' }));
    const [line] = await getDb().select().from(bankLines);
    const extra = flow === 'salary_advance' ? { links: { employeeId: pw.official } } : flow === 'expense' ? { articleId: (await getDb().query.expenseArticles.findFirst())!.id } : {};
    must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow, ...extra }));
    return line;
  };
  it('аванс из выписки попадает в ведомость один раз (в «авансах» и «авансах с карты»), повторное решение не задваивает', async () => {
    const line = await lineOf('salary_advance');
    const row = (await sheetRow(w.ctx.chief, pw.official))!; const off = (await sheetRow(w.ctx.ipacc, pw.official))!;
    expect([row.advances, off.advancesCard]).toEqual([300_000, 300_000]);
    expect(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow: 'salary_advance', links: { employeeId: pw.official } }).then(code)).toBe('CONFLICT');
    expect((await sheetRow(w.ctx.chief, pw.official))?.advances).toBe(300_000);
  });
  it('переучёт зарплатной выплаты авансом: права, обратная запись, один раз в ведомости', async () => {
    const line = await lineOf('salary_payout');
    expect((await sheetRow(w.ctx.chief, pw.official))?.advances).toBe(0);
    const input = { lineId: line.id, employeeId: pw.official, month: MONTH };
    for (const who of [w.ctx.ipacc2, w.ctx.cashman, w.ctx.rest1]) expect(code(await reclassifyAsCardAdvance(who, input))).toBe('FORBIDDEN');
    expect(code(await reclassifyAsCardAdvance(w.ctx.ipacc, { ...input, employeeId: pw.unofficial }))).toBe('VALIDATION');
    expect(code(await reclassifyAsCardAdvance(w.ctx.chief, input))).toBe('OK');
    const moves = await getDb().select().from(moneyMovements).where(eq(moneyMovements.sourceId, line.id)).orderBy(moneyMovements.id);
    expect(moves.map((m) => [m.flow, m.amountDelta, m.revision, m.reversesId !== null])).toEqual([['salary_payout', -300_000, 1, false], ['salary_payout', 300_000, 1, true], ['salary_advance', -300_000, 2, false]]);
    expect(moves.at(-1)?.payrollMonth).toBe(MONTH);
    const decisions = await getDb().select().from(bankLineDecisions).where(eq(bankLineDecisions.lineId, line.id));
    expect(decisions.at(-1)?.note).toBe('reclassified_card_advance');
    const again = await reclassifyAsCardAdvance(w.ctx.chief, input);
    expect(again.ok && again.replayed).toBe(true);
    expect((await sheetRow(w.ctx.chief, pw.official))?.advances).toBe(300_000);
    expect((await sheetRow(w.ctx.ipacc, pw.official))?.advancesCard).toBe(300_000);
  });
  it('не зарплатная строка не переучитывается', async () => {
    const line = await lineOf('expense');
    expect(code(await reclassifyAsCardAdvance(w.ctx.chief, { lineId: line.id, employeeId: pw.official, month: MONTH }))).toBe('CONFLICT');
  });
});

describe('реестр official_pay_register', () => {
  it('в отчёте и выгрузке: свои ИП, несопоставленные не идут, наличной части нет', async () => {
    must(await importIp1(await sample()));
    must(await importOfficialPay(w.ctx.ipacc2, { bytes: await book([['[демо] Сотрудник ИП-3', '', '7000.00', '', '']]), legalEntityId: LE.ip3, month: MONTH }));
    const page = must(await runReport(w.ctx.ipacc, { reportId: 'official_pay_register', filters: { month: MONTH } }));
    expect(page.rows.map((r) => [r.fullName, r.sum])).toEqual([['[демо] Сотрудник официальный', 800_000]]);
    expect(Object.keys(page.rows[0]).filter((k) => /cash|accrued|toPay/i.test(k))).toEqual([]);
    expect(page.columns.map((c) => c.id)).toEqual(['fullName', 'legalEntity', 'month', 'sum']);
    const all = must(await runReport(w.ctx.chief, { reportId: 'official_pay_register', filters: { month: MONTH } }));
    expect(all.rows.map((r) => r.sum).sort()).toEqual([700_000, 800_000]);
    const exported = must(await exportReport(w.ctx.ipacc, { reportId: 'official_pay_register', filters: { month: MONTH } }));
    const wb = new ExcelJS.Workbook(); await wb.xlsx.read(Readable.fromWeb(exported.stream as never));
    const cells: string[] = []; wb.worksheets.forEach((sheet) => sheet.eachRow((row) => row.eachCell((c) => cells.push(String(c.value)))));
    expect(cells).toContain('[демо] Сотрудник официальный');
    expect(cells.filter((c) => /налич|cash|начислено|к выдаче|ИП-3|7000|7 000/i.test(c))).toEqual([]);
    expect(code(await runReport(w.ctx.rest1, { reportId: 'official_pay_register', filters: {} }))).toBe('FORBIDDEN');
  });
});

describe('замена файла 1С при выплатах и утверждении (ревью рисков)', () => {
  const FILE_A = () => book([['[демо] Сотрудник официальный', INN, '8000,00', '', ''], ['Иванов Пётр Неизвестный', '', '5000.00', '', '']]);
  const FILE_B = () => book([['[демо] Сотрудник официальный', INN, '6000,00', '', ''], ['Иванов Пётр Неизвестный', '', '5000.00', '', '']]);
  const FILE_C = () => book([['[демо] Сотрудник официальный', INN, '9000,00', '', '']]);
  const later = (min: number) => w.setNow(new Date(`2026-12-20T07:${String(min).padStart(2, '0')}:00Z`));
  const payOut = () => getDb().insert(payrollPayouts).values({ employeeId: pw.official, month: MONTH, channel: 'cash', amount: 100_000, status: 'active', createdAt: w.ctx.chief.now });
  const card = async () => (await sheetRow(w.ctx.chief, pw.official))?.cardPlanned;

  it('после выплаты бух. по ИП замену не делает; гл. бух без подтверждения получает расхождение и ничего не меняется; с подтверждением файл действует', async () => {
    must(await importIp1(await FILE_A())); later(5);
    await payOut();
    const refused = await importIp1(await FILE_B());
    expect([code(refused), !refused.ok && refused.error.messageKey]).toEqual(['CONFLICT', 'payroll.official.err.locked']);
    expect(await card()).toBe(800_000);
    const asked = must(await importOfficialPay(w.ctx.chief, { bytes: await FILE_B(), legalEntityId: LE.ip1, month: MONTH }));
    expect(asked.confirmRequired).toBe(true);
    expect(asked.diff).toMatchObject({ rowsWas: 2, rowsNow: 2, cardWas: 800_000, cardNow: 600_000 });
    expect(asked.diff?.decreased.map((d) => d.fullName)).toEqual(['[демо] Сотрудник официальный']);
    expect(await card()).toBe(800_000);
    expect(await getDb().select().from(officialPayRows).then((r) => r.length)).toBe(2);
    const done = must(await importOfficialPay(w.ctx.chief, { bytes: await FILE_B(), legalEntityId: LE.ip1, month: MONTH, confirmReplace: true }));
    expect(done.confirmRequired).toBeUndefined();
    expect(await card()).toBe(600_000);
  });
  it('утверждённая ведомость, где есть сотрудники этого ИП, тоже блокирует замену', async () => {
    must(await importIp1(await FILE_A())); later(5);
    const [sheet] = await getDb().insert(payrollSheets).values({ scopeKey: 'office', locationId: null, month: MONTH, status: 'approved', currentRevision: 1, createdAt: w.ctx.chief.now }).returning();
    await getDb().insert(payrollSheetLines).values({ sheetId: sheet.id, revision: 1, status: 'approved', employeeId: pw.official, accrued: 1, advances: 0, paid: 0, offset: 0, toPay: 1, debtStart: 0, carry: 0, authorUserId: w.ctx.chief.actor.userId, createdAt: w.ctx.chief.now });
    expect(code(await importIp1(await FILE_B()))).toBe('CONFLICT');
    expect(await card()).toBe(800_000);
  });
  it('без выплат и утверждения замена идёт как раньше, без подтверждения', async () => {
    must(await importIp1(await FILE_A())); later(5);
    expect(must(await importIp1(await FILE_B())).confirmRequired).toBeUndefined();
    expect(await card()).toBe(600_000);
  });
  it('ручные сопоставления переносятся на новый файл по ИНН и ФИО', async () => {
    must(await importIp1(await FILE_A()));
    const row = must(await getOfficialMonth(w.ctx.ipacc, { month: MONTH })).unmatchedRows[0];
    must(await resolveOfficialRow(w.ctx.ipacc, { rowId: row.rowId, employeeId: pw.official })); later(5);
    const r = must(await importIp1(await book([['[демо] Сотрудник официальный', INN, '6000,00', '', ''], ['иванов  пётр неизвестный', '', '1000.00', '', '']])));
    expect([r.matched, r.unmatched]).toEqual([2, 0]);
    const month = must(await getOfficialMonth(w.ctx.ipacc, { month: MONTH }));
    expect(month.unmatchedRows).toEqual([]);
    expect((await sheetRow(w.ctx.chief, pw.official))?.cardPlanned).toBe(700_000);
  });
  it('повтор старого файла (А, Б, снова А): явный отказ, действует более новый; повтор действующего — replayed', async () => {
    must(await importIp1(await FILE_A())); later(5);
    must(await importIp1(await FILE_B())); later(10);
    const old = await importIp1(await FILE_A());
    expect([code(old), !old.ok && old.error.messageKey]).toEqual(['CONFLICT', 'payroll.official.err.olderFile']);
    const same = await importIp1(await FILE_B());
    expect(same.ok && same.replayed).toBe(true);
    expect(await card()).toBe(600_000);
  });
  it('«разобрать» работает только со строками действующего файла', async () => {
    must(await importIp1(await FILE_A()));
    const old = must(await getOfficialMonth(w.ctx.ipacc, { month: MONTH })).unmatchedRows[0]; later(5);
    must(await importIp1(await FILE_B()));
    const r = await resolveOfficialRow(w.ctx.ipacc, { rowId: old.rowId, employeeId: pw.official });
    expect([code(r), !r.ok && r.error.messageKey]).toEqual(['CONFLICT', 'payroll.official.err.rowStale']);
  });
  it('две строки одного сотрудника: суммы складываются, импорт возвращает предупреждение', async () => {
    const r = must(await importIp1(await book([['[демо] Сотрудник официальный', INN, '3000,00', '', ''], ['[демо] Сотрудник официальный', INN, '2000,00', '', '']])));
    expect(r.duplicates).toEqual([{ fullName: '[демо] Сотрудник официальный', rows: [2, 3] }]);
    expect(await card()).toBe(500_000);
    expect(must(await importIp1(await FILE_C())).duplicates).toEqual([]);
  });
});
