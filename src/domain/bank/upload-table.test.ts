import { eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, bankLineDecisions, bankLines, bankStatements } from '@/db/schema';
import { listTableMappings, parseStatementXlsx, uploadStatement } from './index';
import { parseStatementTable, type TableMapping } from './table';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import type { Ctx } from '@/domain/platform/types';

// Выписки ниже — ЗАГОТОВКИ: вымышленные CSV/TSV, реквизиты ненастоящие (образцов банков заказчика нет).
let w: World;
let acc1Id: string; let acc1: string; let acc3Id: string;
beforeEach(async () => {
  await resetDb(); w = await makeWorld(); w.setNow(new Date('2026-12-07T08:00:00Z'));
  const accs = await getDb().select().from(bankAccounts);
  const a1 = accs.find((a) => a.legalEntityId === LE.ip1)!;
  acc1Id = a1.id; acc1 = a1.accountNumber; acc3Id = accs.find((a) => a.legalEntityId === LE.ip3)!.id;
});

const HEAD = 'Дата;Номер;Приход;Расход;Контрагент;ИНН;Счёт контрагента;Назначение';
const csv = (...rows: string[]) => new TextEncoder().encode(['Выписка [демо];;;;;;;', HEAD, ...rows].join('\r\n'));
const MAPPING: TableMapping = { headerRow: 1, date: 0, amount: { mode: 'split', income: 2, expense: 3 }, number: 1, name: 4, inn: 5, account: 6, purpose: 7 };
const ROW_A = '03.12.2026;7;;1500,00;ООО Заготовка [демо];7700000011;;Тест';
const ROW_B = '04.12.2026;8;300.25;;ООО Заготовка 2 [демо];;;Приход';
const up = (ctx: Ctx, bytes: Uint8Array, extra: Partial<Parameters<typeof uploadStatement>[1]> = {}) =>
  uploadStatement(ctx, { bytes, format: 'table', fileName: 'v.csv', accountId: acc1Id, mapping: MAPPING, ...extra });
const code = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : r.error!.code === 'VALIDATION' ? `VALIDATION ${r.error!.messageKey}` : r.error!.code);
const count = async () => ({ statements: (await getDb().select().from(bankStatements)).length, lines: (await getDb().select().from(bankLines)).length });

describe('выписка таблицей CSV/TSV: загрузка', () => {
  it('бухгалтер своего ИП: строки записаны, пропуск строк файла («Итого») — отдельно от дублей, table_meta сохранён и отдаётся как сопоставление счёта; тот же файл — replayed', async () => {
    const first = await up(w.ctx.ipacc, csv(ROW_A, ROW_B, 'Итого;;300,25;1500,00;;;;'));
    expect(first.ok && [first.data.added, first.data.skipped, first.data.skippedRows, first.data.replayed]).toEqual([2, 0, 1, false]);
    const [st] = await getDb().select().from(bankStatements);
    expect([st.format, st.periodFrom, st.periodTo, st.tableMeta]).toEqual(['table', '2026-12-03', '2026-12-04', { encoding: 'utf-8', delimiter: ';', headers: HEAD.split(';'), mapping: MAPPING }]);
    const saved = await listTableMappings(w.ctx.ipacc);
    expect(saved.ok && saved.data.get(acc1Id)).toEqual({ headers: HEAD.split(';'), mapping: MAPPING });
    const again = await up(w.ctx.ipacc, csv(ROW_A, ROW_B, 'Итого;;300,25;1500,00;;;;'));
    expect(again.ok && [again.data.replayed, again.data.skippedRows]).toEqual([true, 1]);
    expect(await count()).toEqual({ statements: 1, lines: 2 });
  });

  it('чужое ИП — FORBIDDEN, роль без банка — FORBIDDEN, ничего не записано; сопоставление чужого счёта не видно', async () => {
    expect(code(await up(w.ctx.ipacc2, csv(ROW_A)))).toBe('FORBIDDEN');
    expect(code(await up(w.ctx.rest1, csv(ROW_A)))).toBe('FORBIDDEN');
    expect(code(await up(w.ctx.ipacc, csv(ROW_A), { accountId: acc3Id }))).toBe('FORBIDDEN');
    expect(await count()).toEqual({ statements: 0, lines: 0 });
    expect(code(await up(w.ctx.chief, csv(ROW_A)))).toBe('OK');
    const foreign = await listTableMappings(w.ctx.ipacc2);
    expect(foreign.ok && foreign.data.size).toBe(0);
    expect(code(await listTableMappings(w.ctx.rest1))).toBe('FORBIDDEN');
  });

  it('файл без нужных колонок или без сопоставления — понятный отказ, ничего не записано', async () => {
    const noColumns = new TextEncoder().encode('Контрагент;ИНН;Назначение\r\nООО [демо];7700000011;Оплата');
    expect(code(await up(w.ctx.ipacc, noColumns, { mapping: { headerRow: 0, date: -1, amount: { mode: 'signed', amount: -1 } } }))).toBe('VALIDATION bank.err.mappingRequired');
    expect(code(await up(w.ctx.ipacc, csv(ROW_A), { mapping: undefined }))).toBe('VALIDATION bank.err.mappingRequired');
    expect(code(await up(w.ctx.ipacc, csv(ROW_A), { mapping: { ...MAPPING, headerRow: 99 } as TableMapping }))).toBe('VALIDATION bank.err.mappingRequired');
    expect(code(await up(w.ctx.ipacc, csv(ROW_A), { accountId: null }))).toBe('VALIDATION bank.err.accountRequired');
    expect(code(await up(w.ctx.ipacc, new TextEncoder().encode('одна колонка\nи ещё строка')))).toBe('VALIDATION bank.err.tableNotRecognized');
    expect(await count()).toEqual({ statements: 0, lines: 0 });
  });

  it('дубли строк — как у xlsx: две одинаковые комиссии — две строки, пересекающийся файл с ними — 0 новых', async () => {
    const fee = '05.12.2026;;;50,00;Банк [демо];;;Комиссия';
    const first = await up(w.ctx.ipacc, csv(fee, fee));
    expect(first.ok && [first.data.added, first.data.skipped]).toEqual([2, 0]);
    const overlap = await up(w.ctx.ipacc, csv(fee, fee, '06.12.2026;;;70,00;Банк [демо];;;Другая'), { fileName: 'v2.csv' });
    expect(overlap.ok && [overlap.data.added, overlap.data.skipped]).toEqual([1, 2]);
    expect((await getDb().select().from(bankLines).where(eq(bankLines.bankAccountId, acc1Id))).length).toBe(3);
  });

  it('тот же платёж из xlsx с ИНН, затем из CSV без колонки ИНН — новая строка помечена возможным дублем', async () => {
    const book = new ExcelJS.Workbook(); const ws = book.addWorksheet('Выписка');
    ws.addRow(HEAD.split(';')); ws.addRow(ROW_A.split(';'));
    const xlsx = await uploadStatement(w.ctx.ipacc, { bytes: new Uint8Array(await book.xlsx.writeBuffer()), format: 'xlsx', fileName: 'v.xlsx', accountId: acc1Id });
    expect(code(xlsx)).toBe('OK');
    const noInn = new TextEncoder().encode('Дата;Номер;Приход;Расход;Контрагент;Назначение\r\n03.12.2026;7;;1500,00;ООО Заготовка [демо];Тест');
    const second = await up(w.ctx.ipacc, noInn, { mapping: { headerRow: 0, date: 0, amount: { mode: 'split', income: 2, expense: 3 }, number: 1, name: 4, purpose: 5 } });
    expect(second.ok && second.data.added).toBe(1);
    const [line] = await getDb().select().from(bankLines).where(eq(bankLines.statementId, second.ok ? second.data.statementId : ''));
    const [decision] = await getDb().select().from(bankLineDecisions).where(eq(bankLineDecisions.lineId, line.id));
    expect([line.counterpartyInn, decision.status]).toEqual([null, 'possible_duplicate']);
  });

  it('обратный порядок: сначала CSV без колонки ИНН, затем тот же платёж из xlsx с ИНН — строка xlsx помечена возможным дублем', async () => {
    const noInn = new TextEncoder().encode('Дата;Номер;Приход;Расход;Контрагент;Назначение\r\n03.12.2026;7;;1500,00;ООО Заготовка [демо];Тест');
    expect(code(await up(w.ctx.ipacc, noInn, { mapping: { headerRow: 0, date: 0, amount: { mode: 'split', income: 2, expense: 3 }, number: 1, name: 4, purpose: 5 } }))).toBe('OK');
    const book = new ExcelJS.Workbook(); const ws = book.addWorksheet('Выписка');
    ws.addRow(HEAD.split(';')); ws.addRow(ROW_A.split(';'));
    const xlsx = await uploadStatement(w.ctx.ipacc, { bytes: new Uint8Array(await book.xlsx.writeBuffer()), format: 'xlsx', fileName: 'v.xlsx', accountId: acc1Id });
    expect(xlsx.ok && xlsx.data.added).toBe(1);
    const [line] = await getDb().select().from(bankLines).where(eq(bankLines.statementId, xlsx.ok ? xlsx.data.statementId : ''));
    const [decision] = await getDb().select().from(bankLineDecisions).where(eq(bankLineDecisions.lineId, line.id));
    expect([line.counterpartyInn, decision.status]).toEqual(['7700000011', 'possible_duplicate']);
  });

  it('строки те же, что дал бы xlsx по шаблону с теми же данными', async () => {
    const book = new ExcelJS.Workbook(); const ws = book.addWorksheet('Выписка');
    ws.addRow(HEAD.split(';')); [ROW_A, ROW_B].forEach((r) => ws.addRow(r.split(';')));
    const xlsx = await parseStatementXlsx(new Uint8Array(await book.xlsx.writeBuffer()), acc1);
    const table = parseStatementTable(csv(ROW_A, ROW_B), acc1, MAPPING);
    expect(xlsx.ok && table.ok && table.data.statement.lines).toEqual(xlsx.ok && xlsx.data.lines);
  });
});
