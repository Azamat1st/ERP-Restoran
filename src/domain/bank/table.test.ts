import { describe, expect, it } from 'vitest';
import { decodeTable, detectDelimiter, findHeaderRow, parseRows, parseStatementTable, readTable, savedMappingFor, suggestMapping, type TableMapping } from './table';

// Файлы ниже — ЗАГОТОВКИ: вымышленные выписки CSV/TSV, реквизиты заведомо ненастоящие; образцов банков заказчика нет (spec, «Открытые места»).
const ACC = '40802810000000000099';
const utf8 = (s: string) => new TextEncoder().encode(s);
const range = (from: string, to: string, base: number): [string, number][] => Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, i) => [String.fromCharCode(from.charCodeAt(0) + i), base + i]);
const CP1251: Record<string, number> = Object.fromEntries([...range('А', 'я', 0xc0), ['Ё', 0xa8], ['ё', 0xb8], ['№', 0xb9]]);
const cp1251 = (s: string) => Uint8Array.from([...s].map((ch) => CP1251[ch] ?? ch.charCodeAt(0)));
const errorOf = (r: { ok: boolean; error?: { code: string; messageKey?: string; meta?: Record<string, unknown> } }) => (r.ok ? 'OK' : `${r.error!.code} ${r.error!.messageKey} ${JSON.stringify(r.error!.meta ?? {})}`);

const SPLIT_CSV = [
  'Выписка по счёту [демо];40802810000000000099;;;;;;',
  'Период;01.12.2026 - 07.12.2026;;;;;;',
  'Дата операции;Номер документа;Приход;Расход;Контрагент;ИНН контрагента;Счёт контрагента;Назначение платежа',
  '03.12.2026;12;;1 200,50;ООО Мясо [демо];7700000011;40702810000000000001;"Оплата; счёт 5"',
  '04.12.2026 10:15;13;1.234,56;;"ООО ""Ромашка"" [демо]";7700000022;;Поступление',
  '05.12.2026;14;1,234.56;;ИП Иванов [демо];;;Оплата',
  'Итого;;2 469,12;1 200,50;;;;',
].join('\r\n');
const SPLIT: TableMapping = { headerRow: 2, date: 0, amount: { mode: 'split', income: 2, expense: 3 }, number: 1, name: 4, inn: 5, account: 6, purpose: 7 };
/** Одна строка файла (строка 2) → «направление копейки» или текст ошибки. */
const lineOrError = (r: ReturnType<typeof parseStatementTable>) => (r.ok ? `${r.data.statement.lines[0].direction} ${r.data.statement.lines[0].amount}` : errorOf(r));
const SIGNED: TableMapping = { headerRow: 0, date: 0, amount: { mode: 'signed', amount: 1 }, name: 2 };
const signedLine = (amount: string, date = '03.12.2026') => lineOrError(parseStatementTable(utf8(`Дата;Сумма;Контрагент\n${date};${amount};Банк [демо]`), ACC, SIGNED));

describe('bank/table — кодировка, разделитель, строки', () => {
  it('UTF-8 с BOM: BOM срезан; Windows-1251 узнаётся, когда строгий UTF-8 не прошёл', () => {
    const bom = decodeTable(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('Дата;Сумма')]));
    expect([bom.encoding, bom.text]).toEqual(['utf-8', 'Дата;Сумма']);
    const win = decodeTable(cp1251('Дата\tСумма\tПолучатель'));
    expect([win.encoding, win.text]).toEqual(['windows-1251', 'Дата\tСумма\tПолучатель']);
  });

  it('разделитель: точка с запятой, запятая (с «;» внутри кавычек), таб; не таблица — отказ', () => {
    const pick = (text: string) => { const r = detectDelimiter(text); return r.ok ? r.data : r.error.messageKey; };
    expect(pick(SPLIT_CSV)).toBe(';');
    expect(pick('a,b,c\n"1;2",x,y\n"3;4",z,w')).toBe(',');
    expect(pick('a\tb\tc\n1\t2\t3')).toBe('\t');
    expect(pick('просто текст\nбез колонок')).toBe('bank.err.tableNotRecognized');
  });

  it('строки по RFC 4180: кавычки, удвоенная кавычка, перевод строки внутри кавычек', () => {
    expect(parseRows('a;"b;c";"say ""hi"""\r\n"x\ny";2;3\n', ';')).toEqual([['a', 'b;c', 'say "hi"'], ['x\ny', '2', '3']]);
  });

  it('шапка банка перед заголовком пропускается; колонки подбираются по словарю', () => {
    const rows = parseRows(SPLIT_CSV, ';');
    expect(findHeaderRow(rows)).toBe(2);
    expect(suggestMapping(rows[2], 2)).toEqual(SPLIT);
    expect(suggestMapping(['Дата', 'Сумма', 'Получатель', 'Назначение'], 0)).toEqual({ headerRow: 0, date: 0, amount: { mode: 'signed', amount: 1 }, number: null, name: 2, inn: null, account: null, purpose: 3 });
  });
});

describe('bank/table — разбор выписки', () => {
  it('UTF-8, «;», приход и расход двумя колонками: суммы в любом виде, итог пропущен', () => {
    const r = parseStatementTable(utf8(SPLIT_CSV), ACC, SPLIT);
    if (!r.ok) throw new Error(errorOf(r));
    const { statement: s, skipped, meta } = r.data;
    expect(s.lines.map((l) => [l.date, l.direction, l.amount, l.docNumber, l.name, l.inn])).toEqual([
      ['2026-12-03', 'out', 120_050, '12', 'ООО Мясо [демо]', '7700000011'],
      ['2026-12-04', 'in', 123_456, '13', 'ООО "Ромашка" [демо]', '7700000022'],
      ['2026-12-05', 'in', 123_456, '14', 'ИП Иванов [демо]', null]]);
    expect([s.lines[0].purpose, s.lines[0].account, s.accountNumber, s.periodFrom, s.periodTo, s.opening, s.closing, skipped]).toEqual(['Оплата; счёт 5', '40702810000000000001', ACC, '2026-12-03', '2026-12-05', null, null, 1]);
    expect([meta.encoding, meta.delimiter, meta.headers[0], meta.mapping]).toEqual(['utf-8', ';', 'Дата операции', SPLIT]);
  });

  it('Windows-1251, таб, сумма со знаком: минус — списание, плюс — поступление; даты дд.мм.гг, дд/мм/гггг и ISO со временем', () => {
    const text = ['Дата\tСумма\tПолучатель\tНазначение', '03.12.26\t-350,00 RUB\tБанк [демо]\tКомиссия', '04/12/2026\t+5 000\tООО Покупатель [демо]\tОплата', '2026-12-05T09:00:00\t0\tНоль\tПропуск'].join('\n');
    const file = readTable(cp1251(text));
    if (!file.ok) throw new Error(errorOf(file));
    expect([file.data.encoding, file.data.delimiter, file.data.headerRow]).toEqual(['windows-1251', '\t', 0]);
    const r = parseStatementTable(cp1251(text), ACC, suggestMapping(file.data.headers, 0));
    if (!r.ok) throw new Error(errorOf(r));
    expect(r.data.statement.lines.map((l) => [l.date, l.direction, l.amount, l.name])).toEqual([['2026-12-03', 'out', 35_000, 'Банк [демо]'], ['2026-12-04', 'in', 500_000, 'ООО Покупатель [демо]']]);
    expect(r.data.skipped).toBe(1);
  });

  it('обе суммы в строке — отказ с номером строки файла; сумма не число — тоже; отрицательное в колонке расхода — по модулю', () => {
    const bad = SPLIT_CSV.replace('03.12.2026;12;;1 200,50', '03.12.2026;12;10,00;1 200,50');
    expect(errorOf(parseStatementTable(utf8(bad), ACC, SPLIT))).toBe('VALIDATION bank.err.badRow {"row":4}');
    expect(errorOf(parseStatementTable(utf8(SPLIT_CSV.replace('1.234,56', 'сто')), ACC, SPLIT))).toBe('VALIDATION bank.err.badRow {"row":5}');
    const neg = parseStatementTable(utf8(SPLIT_CSV.replace(';1 200,50;ООО', ';-1 200,50;ООО')), ACC, SPLIT);
    expect(neg.ok && [neg.data.statement.lines[0].direction, neg.data.statement.lines[0].amount]).toEqual(['out', 120_050]);
  });

  it('сумма со знаком: скобки, хвостовой минус, тире и знак минуса — списание; DR, CR, прочие буквы и двойной знак — отказ с номером строки', () => {
    expect(['(350,00)', '350,00-', '–350,00', '—350,00', '−350,00', '- 350,00 RUB', '(350,00 RUB)', '(350,00) RUB'].map((a) => signedLine(a))).toEqual(Array(8).fill('out 35000'));
    expect(['+350,00', '350,00 RUB', '350,00'].map((a) => signedLine(a))).toEqual(Array(3).fill('in 35000'));
    expect(['350,00 DR', '350,00 CR', 'CR 350,00', '350,00 abc', '--350,00', '+-350,00', '(-350,00)', '-350,00-', '(350,00'].map((a) => signedLine(a)))
      .toEqual(Array(9).fill('VALIDATION bank.err.badRow {"row":2}'));
  });

  it('две колонки: минус в колонке прихода (сторно) — отказ с номером строки, а не поступление по модулю', () => {
    for (const storno of ['-1.234,56', '(1.234,56)', '1.234,56-']) {
      expect(errorOf(parseStatementTable(utf8(SPLIT_CSV.replace(';1.234,56;;', `;${storno};;`)), ACC, SPLIT))).toBe('VALIDATION bank.err.incomeNegative {"row":5}');
    }
  });

  it('дата: цифры есть, а дата не читается — отказ с номером строки; без цифр («Итого», пусто) — пропуск', () => {
    expect(['2026.12.05', '32.12.2026', '5 дек 2026', '15.13.2026', '31.11.2026'].map((d) => signedLine('350,00', d))).toEqual(Array(5).fill('VALIDATION bank.err.badDate {"row":2}'));
    const r = parseStatementTable(utf8('Дата;Сумма;Контрагент\n03.12.2026;350,00;А\nИтого;350,00;\n;100,00;Остаток'), ACC, SIGNED);
    expect(r.ok && [r.data.statement.lines.length, r.data.skipped]).toEqual([1, 2]);
  });

  it('футер с датой и пустой или нулевой суммой («Остаток на 01.12.2026») — пропуск; с суммой и плохой датой — отказ', () => {
    const r = parseStatementTable(utf8('Дата;Сумма;Контрагент\n03.12.2026;350,00;А\nОстаток на 01.12.2026;;\nОбороты за 01.12.2026;0,00;'), ACC, SIGNED);
    expect(r.ok && [r.data.statement.lines.length, r.data.skipped]).toEqual([1, 2]);
    expect(signedLine('350,00', 'Остаток на 01.12.2026')).toBe('VALIDATION bank.err.badDate {"row":2}');
  });

  it('даты «месяц/день»: второе число больше 12 хоть в одной строке — отказ всего файла, день и месяц не путаются молча', () => {
    const r = parseStatementTable(utf8('Дата;Сумма;Контрагент\n12/05/2026;350,00;А\n12/25/2026;100,00;Б'), ACC, SIGNED);
    expect(errorOf(r)).toBe('VALIDATION bank.err.dateMonthFirst {"row":3}');
    expect(signedLine('350,00', '25/12/2026')).toBe('in 35000');
  });

  it('разряды — только группами по три цифры: дата или «1.234.56» в колонке суммы — отказ, а не 5 122 026,00', () => {
    expect(['1.234.567,89', '1 234 567,89', '1,234,567.89', "1'234'567.89", '1234567,89'].map((a) => signedLine(a))).toEqual(Array(5).fill('in 123456789'));
    expect(['05.12.2026', '1.234.56', '1 2345,00', '12 34,00', '1,23,456.00'].map((a) => signedLine(a))).toEqual(Array(5).fill('VALIDATION bank.err.badRow {"row":2}'));
  });

  it('сумма больше предела точности — отказ с номером строки, а не неточное число', () => {
    expect(signedLine('90 071 992 547 409,91')).toBe('in 9007199254740991');
    expect(signedLine('90 071 992 547 409,92')).toBe('VALIDATION bank.err.badRow {"row":2}');
  });

  it('колонка вне заголовка — «выберите колонки»; ни одной строки — «в файле нет строк»', () => {
    expect(errorOf(parseStatementTable(utf8(SPLIT_CSV), ACC, { ...SPLIT, date: 12 }))).toBe('VALIDATION bank.err.mappingRequired {}');
    expect(errorOf(parseStatementTable(utf8(SPLIT_CSV), ACC, { ...SPLIT, date: -1 }))).toBe('VALIDATION bank.err.mappingRequired {}');
    expect(errorOf(parseStatementTable(utf8(SPLIT_CSV.split('\r\n').slice(0, 3).join('\r\n')), ACC, SPLIT))).toBe('VALIDATION bank.err.empty {}');
  });

  it('прежнее сопоставление счёта подставляется, если заголовки те же (регистр и ё не важны), даже если шапка банка стала длиннее', () => {
    const saved = { headers: parseRows(SPLIT_CSV, ';')[2], mapping: { ...SPLIT, name: null } };
    const longer = parseRows(`Ещё строка шапки;;;;;;;\r\n${SPLIT_CSV.replace('Счёт контрагента', 'СЧЕТ КОНТРАГЕНТА')}`, ';');
    expect(savedMappingFor(longer, saved)).toEqual({ ...SPLIT, name: null, headerRow: 3 });
    expect(savedMappingFor(parseRows(SPLIT_CSV.replace('Назначение платежа', 'Комментарий'), ';'), saved)).toBeNull();
  });
});
