import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Locale } from '@/domain/platform/types';
import type { ColumnDef, Row } from '@/domain/reports/types';
import { formatDateTime, formatMoney, formatQty } from '@/i18n/format';

export type CellEnv = { t: (key: string, values?: Record<string, string | number>) => string; locale: Locale; timeZone: string; symbol: string };

const NEGATIVE = 'font-semibold text-red-text';
const EMPTY = '—';

function numeric(value: unknown, text: string): ReactNode {
  return Number(value) < 0 ? <span className={NEGATIVE}>{text}</span> : text;
}

const localDate = (value: unknown) => String(value instanceof Date ? value.toISOString() : value).slice(0, 10).split('-').reverse().join('.');

/** Значение ячейки так же, как в выгрузке: подписи значений — по enumKey, деньги — копейки, минус — красным (§12). */
export function renderCell(col: ColumnDef, row: Row, env: CellEnv): ReactNode {
  const value = row[col.id];
  if (value === null || value === undefined || value === '') return col.emptyKey ? env.t(col.emptyKey) : EMPTY;
  const label = (v: unknown) => (col.enumKey ? env.t(`${col.enumKey}.${String(v)}`) : String(v));
  switch (col.type) {
    case 'number': return numeric(value, formatQty(Number(value), env.locale));
    case 'qty': {
      const unit = col.unitColumn && row[col.unitColumn] ? ` ${env.t(`common.unit.${String(row[col.unitColumn])}`)}` : '';
      return numeric(value, `${formatQty(Number(value), env.locale)}${unit}`);
    }
    case 'money': return numeric(value, formatMoney(Number(value), { locale: env.locale, symbol: env.symbol }));
    case 'percent': return numeric(value, `${formatQty(Number(value), env.locale)} %`);
    case 'datetime': return formatDateTime(value as string | Date, { locale: env.locale, timeZone: env.timeZone, withSeconds: col.seconds });
    case 'date': return localDate(value);
    case 'status': return label(value);
    case 'flags': return (Array.isArray(value) ? value : [value]).map(label).join(', ');
    case 'link': {
      if (typeof value !== 'object' || !('href' in value)) return String(value);
      const link = value as { text: unknown; href: unknown };
      return <Link href={String(link.href)} className="underline">{String(link.text)}</Link>;
    }
    case 'text': return col.shortCode ? shortCode(String(value)) : String(value);
  }
}

const SHORT_CODE_LENGTH = 4;
/** «…7F3A»: последние четыре знака идентификатора, чтобы отличать устройства без сырого id. */
export function shortCode(id: string): string {
  return `…${id.slice(-SHORT_CODE_LENGTH).toUpperCase()}`;
}
