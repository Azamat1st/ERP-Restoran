// Разбор рублей из текста: чистый файл без сервера и без базы. Его берут браузер (вставка из таблицы, выписка CSV/TSV)
// и сервер (выписка 1С и xlsx, файл 1С по зарплате) — одно правило «текст → копейки» на всех.
import type { Money } from './types';

/** «1234,56» или «1 234.5» → копейки; не число, больше двух знаков после запятой или копеек больше `Number.MAX_SAFE_INTEGER` — null. */
export function toKopecks(raw: string | undefined | null): Money | null {
  const s = (raw ?? '').replace(/[\s  ]/g, '').replace(',', '.');
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const kop = Number(m[2]) * 100 + Number((m[3] ?? '0').padEnd(2, '0'));
  if (!Number.isSafeInteger(kop)) return null;
  return m[1] ? -kop : kop;
}
