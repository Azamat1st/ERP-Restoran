import type { Locale, Money, Qty } from '@/domain/platform/types';
import { INTL_LOCALE } from './locale';

const KOPECKS = 100;

/** «44 443 ₽», копейки — только если не нули (§3). */
export function formatMoney(kopecks: Money, opts: { locale: Locale; symbol: string }): string {
  const fraction = kopecks % KOPECKS !== 0 ? 2 : 0;
  const number = new Intl.NumberFormat(INTL_LOCALE[opts.locale], { minimumFractionDigits: fraction, maximumFractionDigits: fraction })
    .format((kopecks === 0 ? 0 : kopecks) / KOPECKS); // −0 (сумма float8 в SQL) — без знака
  return `${number} ${opts.symbol}`;
}

/** Количество: до 3 знаков после запятой. */
export function formatQty(qty: Qty, locale: Locale): string {
  return new Intl.NumberFormat(INTL_LOCALE[locale], { maximumFractionDigits: 3 }).format(qty);
}

/** Журнал: «04.12.2026 11:40:27»; остальные экраны: «04.12 11:40». Всегда в часовом поясе бизнеса. */
export function formatDateTime(at: Date | string, opts: { locale: Locale; timeZone: string; withSeconds?: boolean }): string {
  const parts = new Intl.DateTimeFormat(INTL_LOCALE[opts.locale], {
    timeZone: opts.timeZone, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(typeof at === 'string' ? new Date(at) : at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return opts.withSeconds
    ? `${part('day')}.${part('month')}.${part('year')} ${part('hour')}:${part('minute')}:${part('second')}`
    : `${part('day')}.${part('month')} ${part('hour')}:${part('minute')}`;
}

/** Календарная дата `YYYY-MM-DD` (день без времени и пояса, например день накладной) как `дд.мм.гггг`; не дата — как есть. */
export function formatDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : ymd;
}
