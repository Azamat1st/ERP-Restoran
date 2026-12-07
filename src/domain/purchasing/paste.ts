// «Вставить из таблицы» (R39, решение 10 части C): разбор строк накладной из буфера и сопоставление с товарами.
// Чистый файл без сервера: его импортирует браузер (лист вставки на /p/purchase), как `purchasing/warnings`.
import { toKopecks } from '@/domain/platform/kopecks';
import { parseQty } from '@/domain/catalog/units';
import type { Product } from '@/domain/catalog/types';
import type { Id, Money } from '@/domain/platform/types';
import { matchesSearch, normalizeSearch } from '@/i18n/search';

/** Сколько кандидатов показывает строка «выберите». */
export const PASTE_CANDIDATES = 5;

export type PasteProduct = Pick<Product, 'id' | 'name' | 'baseUnit'>;
/** found — точное имя; check — единственное вхождение; choose — несколько (до 5); notFound — выбрать вручную или пропустить. */
export type PasteMatch = { status: 'found' | 'check'; productId: Id } | { status: 'choose'; candidates: Id[] } | { status: 'notFound' };
export type PasteRow = {
  /** Номер строки во вставленном тексте, с 1. */
  line: number;
  name: string;
  /** Количество как вставлено, без пробелов; проверяется по единице товара в `pasteLine`. */
  qtyText: string;
  price: Money | null;
  sum: Money | null;
  /** Ключ ошибки цены (или суммы, когда цены нет). */
  priceError: string | null;
  match: PasteMatch;
};
export type PasteResult = { rows: PasteRow[]; headerSkipped: boolean; overflow: number };
/** pricePasted — во вставке была цена или сумма (в том числе с ошибкой): тогда прошлая цена поставщика не подставляется. */
export type PasteLine = { qtyText: string; qty: number | null; price: Money | null; pricePasted: boolean; errors: { qty?: string; price?: string } };

const SPACES = /\s/g;
const NUMBER = /^-?\d+([.,]\d+)?$/;
const isNumber = (cell: string | undefined) => NUMBER.test((cell ?? '').replace(SPACES, ''));

/** Разделитель колонок: табуляция (Excel, Google Таблицы), иначе «;», иначе запятая. */
const delimiterOf = (text: string) => (text.includes('\t') ? '\t' : text.includes(';') ? ';' : ',');

/** Строки и ячейки; ячейка, начатая кавычкой, — до закрывающей (внутри разделители и перевод строки, «""» — кавычка). */
function splitTable(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      rows.push([...row, cell]); row = []; cell = '';
    } else cell += ch;
  }
  return [...rows, [...row, cell]].map((r) => r.map((c) => c.trim()));
}

/** Рубли из ячейки → копейки; пустая — null без ошибки. */
function moneyCell(cell: string | undefined, currencySymbol: string | undefined): { value: Money | null; error: string | null } {
  const raw = (currencySymbol ? (cell ?? '').split(currencySymbol).join('') : cell ?? '').replace(SPACES, '');
  if (!raw) return { value: null, error: null };
  const value = toKopecks(raw);
  if (value === null) return { value: null, error: 'errors.field.number' };
  return value < 0 ? { value: null, error: 'errors.field.negative' } : { value, error: null };
}

/** Точное имя → найдено; иначе вхождение в любую сторону (часть названия или название внутри строки накладной). */
export function matchProduct(name: string, products: readonly PasteProduct[]): PasteMatch {
  const key = normalizeSearch(name);
  const exact = products.filter((p) => normalizeSearch(p.name) === key);
  if (exact.length === 1) return { status: 'found', productId: exact[0].id };
  const hits = exact.length > 1 ? exact : products.filter((p) => matchesSearch(name, p.name) || matchesSearch(p.name, name));
  if (hits.length === 0) return { status: 'notFound' };
  if (hits.length === 1) return { status: 'check', productId: hits[0].id };
  return { status: 'choose', candidates: hits.slice(0, PASTE_CANDIDATES).map((p) => p.id) };
}

/**
 * Вставленный текст → строки «Товар | Количество | Цена [| Сумма]». Первая строка — заголовок, если в ней две колонки и больше,
 * а в колонках количества и цены нет чисел. Строк — не больше `room` (сколько осталось до 50 в форме), остальные — `overflow`.
 */
export function parsePaste(text: string, products: readonly PasteProduct[], opts: { room: number; currencySymbol?: string }): PasteResult {
  const table = splitTable(text, delimiterOf(text)).map((cells, i) => ({ cells, line: i + 1 })).filter((r) => r.cells.some((c) => c !== ''));
  const first = table[0]?.cells;
  const headerSkipped = !!first && first.length >= 2 && !isNumber(first[1]) && !isNumber(first[2]);
  const data = (headerSkipped ? table.slice(1) : table).filter((r) => r.cells[0] !== '');
  const room = Math.max(0, opts.room);
  const rows = data.slice(0, room).map(({ cells, line }): PasteRow => {
    const price = moneyCell(cells[2], opts.currencySymbol);
    const sum = moneyCell(cells[3], opts.currencySymbol);
    return { line, name: cells[0], qtyText: (cells[1] ?? '').replace(SPACES, ''), price: price.value, sum: sum.value,
      priceError: price.error ?? (cells[2] ? null : sum.error), match: matchProduct(cells[0], products) };
  });
  return { rows, headerSkipped, overflow: data.length - rows.length };
}

/** Строка для формы по выбранному товару: количество по его единице (`parseQty`, у «шт» целое), цена — из цены или суммы. */
export function pasteLine(row: PasteRow, product: PasteProduct): PasteLine {
  const parsed = parseQty(row.qtyText, product.baseUnit);
  const qty = parsed.ok ? parsed.value : null;
  const fromSum = row.priceError === null && row.price === null && row.sum !== null && qty !== null ? Math.round(row.sum / qty) : null;
  const errors: PasteLine['errors'] = {};
  if (!parsed.ok) errors.qty = parsed.messageKey;
  if (row.priceError) errors.price = row.priceError;
  const pricePasted = row.price !== null || row.sum !== null || row.priceError !== null;
  return { qtyText: row.qtyText, qty, price: row.price ?? fromSum, pricePasted, errors };
}

/**
 * Цена строки в форме: из вставки; `previous` (прошлая цена поставщика) — только когда цены во вставке не было совсем.
 * Цена с ошибкой даёт пустую цену: её ловит проверка формы, а правдоподобная чужая цена прошла бы незамеченной.
 */
export function formPrice(line: Pick<PasteLine, 'price' | 'pricePasted'>, previous: Money | null): Money | null {
  return line.pricePasted ? line.price : previous;
}
