// Выписка таблицей CSV/TSV (spec D+E, решение 2): чистый разборщик без базы и сервера — тот же код даёт предпросмотр в браузере
// и запись на сервере (сервер разбирает файл заново и верит только себе). Образцов банков заказчика нет: правила общие.
import { z } from 'zod';
import { err, ok } from '@/domain/platform/result';
import { toKopecks } from '@/domain/platform/kopecks';
import type { Money, Result } from '@/domain/platform/types';
import { MAX_STATEMENT_ROWS, type ParsedLine, type ParsedStatement } from './types';

export const TABLE_ENCODINGS = ['utf-8', 'windows-1251'] as const;
export type TableEncoding = (typeof TABLE_ENCODINGS)[number];
/** Порядок — приоритет при равенстве: таб, точка с запятой, запятая. */
export const TABLE_DELIMITERS = ['\t', ';', ','] as const;
export type TableDelimiter = (typeof TABLE_DELIMITERS)[number];

const SAMPLE_LINES = 20;
const MIN_COLUMNS = 3;
const MAX_HEADER_ROW = 50;
const MAX_COLUMN = 200;

const COLUMN = z.number().int().min(0).max(MAX_COLUMN);
const OPTIONAL_COLUMN = COLUMN.nullable().optional();
/** Сопоставление колонок (spec D+E, 2.5): номера колонок с нуля в строке заголовков `headerRow`. В форме `-1` у обязательной — «не выбрано», схема его не пропускает. */
export const TABLE_MAPPING_SCHEMA = z.object({
  headerRow: z.number().int().min(0).max(MAX_HEADER_ROW),
  date: COLUMN,
  amount: z.discriminatedUnion('mode', [z.object({ mode: z.literal('split'), income: COLUMN, expense: COLUMN }), z.object({ mode: z.literal('signed'), amount: COLUMN })]),
  number: OPTIONAL_COLUMN, name: OPTIONAL_COLUMN, inn: OPTIONAL_COLUMN, account: OPTIONAL_COLUMN, purpose: OPTIONAL_COLUMN,
});
export type TableMapping = z.infer<typeof TABLE_MAPPING_SCHEMA>;
export const OPTIONAL_COLUMNS = ['number', 'name', 'inn', 'account', 'purpose'] as const;
/** Как прочитана выписка — `bank_statements.table_meta`; схема проверяет его при чтении. */
export const TABLE_META_SCHEMA = z.object({ encoding: z.enum(TABLE_ENCODINGS), delimiter: z.enum(TABLE_DELIMITERS), headers: z.array(z.string()), mapping: TABLE_MAPPING_SCHEMA });
export type TableMeta = z.infer<typeof TABLE_META_SCHEMA>;
export type SavedTableMapping = { headers: string[]; mapping: TableMapping };
export type TableFile = { encoding: TableEncoding; delimiter: TableDelimiter; rows: string[][]; headerRow: number; headers: string[] };

const BOM = '﻿';

export function decodeTable(bytes: Uint8Array): { text: string; encoding: TableEncoding } {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { text: text.startsWith(BOM) ? text.slice(1) : text, encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1251').decode(bytes), encoding: 'windows-1251' };
  }
}

/** RFC 4180: поле в кавычках может нести разделитель, перевод строки и удвоенную кавычку. Пустая последняя строка отбрасывается. */
export function parseRows(text: string, delimiter: TableDelimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = []; let field = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

/** Побеждает разделитель, у которого больше строк с одинаковым числом колонок (≥ 3) среди первых 20 непустых. */
export function detectDelimiter(text: string): Result<TableDelimiter> {
  const sample = text.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '').slice(0, SAMPLE_LINES).join('\n');
  let best: { delimiter: TableDelimiter; score: number } | null = null;
  for (const delimiter of TABLE_DELIMITERS) {
    const counts = new Map<number, number>();
    for (const r of parseRows(sample, delimiter)) if (r.length >= MIN_COLUMNS) counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
    const score = Math.max(0, ...counts.values());
    if (score > 0 && (!best || score > best.score)) best = { delimiter, score };
  }
  return best ? ok(best.delimiter) : err('VALIDATION', 'bank.err.tableNotRecognized');
}

export const normHeader = (v: string) => v.toLowerCase().replace(/ё/g, 'е').replace(/[*:]/g, '').replace(/\s+/g, ' ').trim();

type Field = 'date' | 'income' | 'expense' | 'amount' | (typeof OPTIONAL_COLUMNS)[number];
/** Словарь заголовков; порядок важен: «ИНН контрагента» — ИНН, а не контрагент; «Сумма по кредиту» — приход, а не сумма. */
const FIELD_WORDS: [Field, string[]][] = [
  ['inn', ['инн']],
  ['account', ['счет контрагента', 'счет получателя', 'счет плательщика', 'счет корреспондента']],
  ['purpose', ['назначение', 'основание']],
  ['date', ['дата']],
  ['number', ['номер', '№']],
  ['income', ['приход', 'кредит', 'поступлени', 'зачислени']],
  ['expense', ['расход', 'дебет', 'списани']],
  ['amount', ['сумма']],
  ['name', ['контрагент', 'получатель', 'плательщик', 'наименование', 'корреспондент']],
];
const fieldOf = (header: string): Field | null => {
  const h = normHeader(header);
  return h ? (FIELD_WORDS.find(([, words]) => words.some((w) => h.includes(w)))?.[0] ?? null) : null;
};

/** Строка заголовков: ≥ 3 непустых ячеек и совпадения со словарём (сначала ищется строка с двумя совпадениями); иначе строка 0. */
export function findHeaderRow(rows: string[][]): number {
  const head = rows.slice(0, MAX_HEADER_ROW + 1);
  const at = (hits: number) => head.findIndex((r) => r.filter((c) => c.trim() !== '').length >= MIN_COLUMNS && r.filter((c) => fieldOf(c) !== null).length >= hits);
  const strong = at(2);
  return strong >= 0 ? strong : Math.max(at(1), 0);
}

export function suggestMapping(headers: string[], headerRow: number): TableMapping {
  const found = new Map<Field, number>();
  headers.forEach((h, i) => { const f = fieldOf(h); if (f && !found.has(f)) found.set(f, i); });
  const col = (f: Field) => found.get(f) ?? null;
  const split = found.has('income') && found.has('expense');
  return {
    headerRow, date: col('date') ?? -1,
    amount: split || !found.has('amount') ? { mode: 'split', income: col('income') ?? -1, expense: col('expense') ?? -1 } : { mode: 'signed', amount: col('amount')! },
    number: col('number'), name: col('name'), inn: col('inn'), account: col('account'), purpose: col('purpose'),
  };
}

/** Индексы обязательных колонок выбраны и все колонки есть в строке заголовков. */
export function mappingComplete(mapping: TableMapping, columns: number): boolean {
  const required = [mapping.date, ...(mapping.amount.mode === 'split' ? [mapping.amount.income, mapping.amount.expense] : [mapping.amount.amount])];
  const optional = OPTIONAL_COLUMNS.map((k) => mapping[k]).filter((v): v is number => typeof v === 'number');
  return required.every((i) => i >= 0 && i < columns) && optional.every((i) => i >= 0 && i < columns);
}

/** Прежнее сопоставление счёта, если в файле есть строка с теми же заголовками (нормализованно, по порядку); строка заголовков — найденная. */
export function savedMappingFor(rows: string[][], saved: SavedTableMapping | undefined | null): TableMapping | null {
  if (!saved) return null;
  const want = saved.headers.map(normHeader).join('\u0001');
  const at = rows.slice(0, MAX_HEADER_ROW + 1).findIndex((r) => r.map(normHeader).join('\u0001') === want);
  return at >= 0 ? { ...saved.mapping, headerRow: at } : null;
}

export function readTable(bytes: Uint8Array): Result<TableFile> {
  const { text, encoding } = decodeTable(bytes);
  const delimiter = detectDelimiter(text);
  if (!delimiter.ok) return delimiter;
  const rows = parseRows(text, delimiter.data);
  const headerRow = findHeaderRow(rows);
  return ok({ encoding, delimiter: delimiter.data, rows, headerRow, headers: (rows[headerRow] ?? []).map((h) => h.trim()) });
}

/** «дд.мм.гггг», «дд.мм.гг», «дд/мм/гггг», ISO; время после пробела или «T» отбрасывается. Не дата — null. */
function dateOf(cell: string): string | null {
  const s = cell.trim().split(/[ T]/)[0];
  const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})$/.exec(s);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const [y, m, d] = dmy ? [Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]), Number(dmy[2]), Number(dmy[1])] : iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [0, 0, 0];
  if (!y) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Минус для класса символов регулярки: дефис (экранирован), тире и знак минуса — банки и Excel пишут любой из них. */
const MINUS = '\\-\u2010-\u2015\u2212\uFE63\uFF0D';
const BLANK_RE = new RegExp(`^[${MINUS}\\s]*$`);
/** Знак впереди (`+` или минус) и минус в хвосте; между ними — число. */
const SIGN_RE = new RegExp(`^([+${MINUS}])?\\s*(.*?)\\s*([${MINUS}])?$`, 's');
/** Обозначение валюты при сумме — не знак: символ валюты или код. Прочие буквы (DR, CR…) могут нести направление — такая ячейка не читается. */
const CURRENCY = String.raw`(?:\p{Sc}|rub|rur|usd|eur|uzs|руб\.?|р\.?|сум|сўм|so[ʻ'’]?m)`;
const CURRENCY_START = new RegExp(`^${CURRENCY}\\s*`, 'iu');
const CURRENCY_END = new RegExp(`\\s*${CURRENCY}$`, 'iu');
const stripCurrency = (s: string) => s.replace(CURRENCY_START, '').replace(CURRENCY_END, '').trim();

/** Разделитель разрядов между группами: пробелы, апостроф и тот из «.» / «,», что не десятичный. */
const GROUPED_RE = /^\d{1,3}(?:[\s'’.,]\d{3})+$/;

/**
 * Число без знака → копейки. При «,» и «.» вместе десятичный — последний; один из них, встреченный раз, — десятичный, чаще — разряды.
 * Разряды — только группами по три цифры («05.12.2026» и «1.234.56» — не числа); не число — null.
 */
function unsignedKopecks(body: string): Money | null {
  if (!/^\d[\d\s'’.,]*$/.test(body)) return null;
  const at = Math.max(body.lastIndexOf(','), body.lastIndexOf('.'));
  const sep = at >= 0 ? body[at] : null;
  const decimal = sep && ((body.includes(',') && body.includes('.')) || body.split(sep).length === 2) ? sep : null;
  const [whole, frac] = decimal ? [body.slice(0, at), body.slice(at + 1)] : [body, ''];
  if (decimal && (!/^\d{1,2}$/.test(frac) || whole.includes(decimal))) return null;
  if (!/^\d+$/.test(whole) && !GROUPED_RE.test(whole)) return null;
  return toKopecks(frac ? `${whole.replace(/\D/g, '')}.${frac}` : whole.replace(/\D/g, ''));
}

/**
 * Ячейка суммы → копейки со знаком. Пусто или прочерк — `undefined`. Минус — впереди, в хвосте («350,00-») или скобки «(350,00)»;
 * два знака сразу, буквы кроме валюты, всё нераспознанное — null (строка не читается), а не молчаливый срез знака.
 */
function amountOf(cell: string): Money | null | undefined {
  if (BLANK_RE.test(cell)) return undefined;
  const raw = stripCurrency(cell.trim());
  const paren = /^\((.*)\)$/s.exec(raw);
  const sign = SIGN_RE.exec(stripCurrency(paren ? paren[1] : raw));
  if (!sign) return null;
  const [, lead, body, trail] = sign;
  if ([paren, lead, trail].filter(Boolean).length > 1) return null;
  const kop = unsignedKopecks(stripCurrency(body));
  if (kop === null) return null;
  const negative = Boolean(paren || trail || (lead && lead !== '+'));
  return negative && kop ? -kop : kop;
}

const cellAt = (row: string[], i: number | null | undefined) => (typeof i === 'number' && i >= 0 ? (row[i] ?? '').trim() : '');
const textAt = (row: string[], i: number | null | undefined) => cellAt(row, i) || null;

type RowResult = { line: ParsedLine } | { skip: true } | { error: string };

/**
 * Строка файла → строка выписки, пропуск или ключ ошибки. Пропуск — дата без цифр («Итого») или пустые и нулевые суммы
 * (футер «Остаток на 01.12.2026»: дата у него не проверяется); дата проверяется только у строки с суммой.
 */
function rowOf(row: string[], mapping: TableMapping): RowResult {
  const dateCell = cellAt(row, mapping.date);
  if (!/\d/.test(dateCell)) return { skip: true };
  const a = mapping.amount;
  const [income, expense] = a.mode === 'split' ? [amountOf(cellAt(row, a.income)), amountOf(cellAt(row, a.expense))] : [amountOf(cellAt(row, a.amount)), undefined];
  if (income === null || expense === null) return { error: 'bank.err.badRow' };
  // сторно в колонке прихода — не поступление по модулю: направление решает бухгалтер; в колонке расхода знак — только запись расхода
  if (a.mode === 'split' && (income ?? 0) < 0) return { error: 'bank.err.incomeNegative' };
  const inc = a.mode === 'split' ? (income ?? 0) : Math.max(income ?? 0, 0);
  const out = a.mode === 'split' ? Math.abs(expense ?? 0) : Math.max(-(income ?? 0), 0);
  if (inc > 0 && out > 0) return { error: 'bank.err.badRow' };
  if (inc === 0 && out === 0) return { skip: true };
  const date = dateOf(dateCell);
  if (!date) return { error: 'bank.err.badDate' };
  return { line: { date, docNumber: textAt(row, mapping.number), direction: inc > 0 ? 'in' : 'out', amount: inc > 0 ? inc : out,
    name: textAt(row, mapping.name), inn: textAt(row, mapping.inn), account: textAt(row, mapping.account), purpose: textAt(row, mapping.purpose) } };
}

/** «мм/дд/гггг»: у даты с косой чертой второе число больше 12 — индекс первой такой строки, иначе -1. */
const monthFirstAt = (data: string[][], mapping: TableMapping) =>
  data.findIndex((row) => { const m = /^\d{1,2}\/(\d{1,2})\/\d{2,4}(?:[ T]|$)/.exec(cellAt(row, mapping.date)); return m !== null && Number(m[1]) > 12; });

/**
 * Строки после заголовка → строки выписки. Пропуск (`skipped`) — строка без цифр в дате («Итого») или с нулевыми суммами;
 * ошибка — с номером строки файла (`meta.row`): `bank.err.badDate`, `badRow`, `incomeNegative`, `dateMonthFirst` (даты «месяц/день» — отказ всего файла),
 * `tooManyCells` — в строке есть непустая ячейка правее последней колонки заголовка: колонки сдвинуты (десятичная запятая при разделителе-запятой), не угадываем.
 */
export function parseTableRows(rows: string[][], accountNumber: string, mapping: TableMapping): Result<{ statement: ParsedStatement; skipped: number }> {
  const width = rows[mapping.headerRow]?.length ?? 0;
  if (!mappingComplete(mapping, width)) return err('VALIDATION', 'bank.err.mappingRequired');
  const data = rows.slice(mapping.headerRow + 1);
  if (data.length > MAX_STATEMENT_ROWS) return err('VALIDATION', 'bank.err.tooManyRows', { meta: { max: MAX_STATEMENT_ROWS } });
  const fileRow = (n: number) => mapping.headerRow + n + 2;
  const monthFirst = monthFirstAt(data, mapping);
  if (monthFirst >= 0) return err('VALIDATION', 'bank.err.dateMonthFirst', { meta: { row: fileRow(monthFirst) } });
  const lines: ParsedLine[] = [];
  let skipped = 0;
  for (const [n, row] of data.entries()) {
    if (row.every((c) => c.trim() === '')) continue;
    if (row.slice(width).some((c) => c.trim() !== '')) return err('VALIDATION', 'bank.err.tooManyCells', { meta: { row: fileRow(n) } });
    const r = rowOf(row, mapping);
    if ('error' in r) return err('VALIDATION', r.error, { meta: { row: fileRow(n) } });
    if ('skip' in r) skipped += 1; else lines.push(r.line);
  }
  if (lines.length === 0) return err('VALIDATION', 'bank.err.empty');
  const dates = lines.map((l) => l.date).sort();
  return ok({ statement: { accountNumber, periodFrom: dates[0], periodTo: dates[dates.length - 1], opening: null, totalIn: null, totalOut: null, closing: null, lines }, skipped });
}

/** Файл → выписка счёта `accountNumber` по сопоставлению и то, как она прочитана (`meta` для `table_meta`). */
export function parseStatementTable(bytes: Uint8Array, accountNumber: string, mapping: TableMapping): Result<{ statement: ParsedStatement; skipped: number; meta: TableMeta }> {
  const file = readTable(bytes);
  if (!file.ok) return file;
  const parsed = parseTableRows(file.data.rows, accountNumber, mapping);
  if (!parsed.ok) return parsed;
  const headers = (file.data.rows[mapping.headerRow] ?? []).map((h) => h.trim());
  return ok({ ...parsed.data, meta: { encoding: file.data.encoding, delimiter: file.data.delimiter, headers, mapping } });
}
