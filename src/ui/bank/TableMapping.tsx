'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { OPTIONAL_COLUMNS, parseTableRows, readTable, savedMappingFor, suggestMapping, type SavedTableMapping, type TableFile, type TableMapping } from '@/domain/bank/table';
import type { DomainError, Locale, Result } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { ListCard } from '@/ui/kit/ListCard';
import { INPUT, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';

const PREVIEW_ROWS = 5;
const DELIMITER_KEY = { ';': 'semicolon', ',': 'comma', '\t': 'tab' } as const;
const ENCODING_KEY = { 'utf-8': 'utf8', 'windows-1251': 'windows1251' } as const;
export const isTableFile = (name: string) => /\.(csv|tsv)$/i.test(name);

/**
 * Таблица CSV/TSV в форме загрузки: разбор в браузере тем же `bank/table.ts`, что и на сервере. Сопоставление — прежнее для счёта,
 * если заголовки те же (счёт подставляется сам, когда такие заголовки знает ровно один счёт), иначе подбор по словарю.
 */
export function useTableStatement(accounts: { id: string }[], saved: Record<string, SavedTableMapping>) {
  const [table, setTable] = useState<Result<TableFile> | null>(null);
  const [mapping, setMapping] = useState<TableMapping | null>(null);
  const savedFor = (file: TableFile, accountId: string) => savedMappingFor(file.rows, saved[accountId]);
  /** Новый файл → разбор; вернёт счёт, который надо выбрать (или текущий). */
  const read = async (file: File | null, accountId: string): Promise<string> => {
    setTable(null); setMapping(null);
    if (!file || !isTableFile(file.name)) return accountId;
    const parsed = readTable(new Uint8Array(await file.arrayBuffer()));
    setTable(parsed);
    if (!parsed.ok) return accountId;
    const known = accounts.filter((a) => savedFor(parsed.data, a.id));
    const account = accountId || (known.length === 1 ? known[0].id : '');
    setMapping((account ? savedFor(parsed.data, account) : null) ?? suggestMapping(parsed.data.headers, parsed.data.headerRow));
    return account;
  };
  const accountChanged = (accountId: string) => { const prev = table?.ok ? savedFor(table.data, accountId) : null; if (prev) setMapping(prev); };
  const preview = table?.ok && mapping ? parseTableRows(table.data.rows, '', mapping) : null;
  return { table, mapping, setMapping, read, accountChanged, preview };
}

/** Ошибки строки файла: на экране — с номером строки (`bank.upload.<имя>`), в общем виде — `bank.err.<имя>`. */
const ROW_ERRORS = ['badRow', 'badDate', 'incomeNegative', 'dateMonthFirst', 'tooManyCells'];

function errorText(t: ReturnType<typeof useTranslations>, error: DomainError): string {
  const name = error.messageKey.replace(/^bank\.err\./, '');
  return ROW_ERRORS.includes(name) && typeof error.meta?.row === 'number' ? t(`bank.upload.${name}`, { row: error.meta.row }) : t(error.messageKey);
}

type Props = { table: Result<TableFile>; mapping: TableMapping | null; onChange: (m: TableMapping) => void; preview: ReturnType<typeof parseTableRows> | null; currencySymbol: string };

/** «Кодировка · Разделитель», вид суммы, выпадающие списки колонок и первые строки разбора (на телефоне — столбиком и карточками). */
export function TableMappingFields({ table, mapping, onChange, preview, currencySymbol }: Props) {
  const t = useTranslations('bank');
  const tAll = useTranslations();
  const locale = useLocale() as Locale;
  if (!table.ok) return <p role="alert" className={`rounded-control border p-3 text-body ${TONE_CLASSES.bad}`} data-testid="bank-table-error">{errorText(tAll, table.error)}</p>;
  if (!mapping) return null;
  const file = table.data;
  const options = (file.rows[mapping.headerRow] ?? []).map((h, i) => ({ value: i, label: h.trim() || t('upload.colN', { n: i + 1 }) }));
  const column = (key: string, value: number | null | undefined, set: (v: number) => void, required: boolean) => (
    <label key={key} className="flex flex-col gap-1 text-small text-ink-muted">
      <span>{t(`upload.col.${key}`)}{required ? ' *' : ''}</span>
      <select className={INPUT} value={typeof value === 'number' && value >= 0 ? String(value) : ''} data-testid={`bank-col-${key}`}
        onChange={(e) => set(e.target.value === '' ? -1 : Number(e.target.value))}>
        <option value="">{t('upload.col.none')}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  const a = mapping.amount;
  const amountColumns = a.mode === 'split'
    ? [column('income', a.income, (v) => onChange({ ...mapping, amount: { ...a, income: v } }), true), column('expense', a.expense, (v) => onChange({ ...mapping, amount: { ...a, expense: v } }), true)]
    : [column('amount', a.amount, (v) => onChange({ ...mapping, amount: { ...a, amount: v } }), true)];
  const pressed = `${SECONDARY_BUTTON} flex-1 aria-pressed:border-black aria-pressed:ring-2 aria-pressed:ring-black`;
  return (
    <div className="space-y-3" data-testid="bank-table">
      <p className="text-small text-ink-muted" data-testid="bank-table-format">
        {t('upload.encoding', { name: t(`upload.encodingName.${ENCODING_KEY[file.encoding]}`) })} · {t('upload.delimiter', { name: t(`upload.delimiterName.${DELIMITER_KEY[file.delimiter]}`) })}
      </p>
      <div role="group" aria-label={t('upload.amountMode.label')} className="flex gap-2">
        <button type="button" className={pressed} aria-pressed={a.mode === 'split'} onClick={() => onChange({ ...mapping, amount: { mode: 'split', income: -1, expense: -1 } })}>{t('upload.amountMode.split')}</button>
        <button type="button" className={pressed} aria-pressed={a.mode === 'signed'} onClick={() => onChange({ ...mapping, amount: { mode: 'signed', amount: -1 } })}>{t('upload.amountMode.signed')}</button>
      </div>
      <fieldset className="grid gap-2 lg:grid-cols-2">
        <legend className="mb-1 text-body font-semibold">{t('upload.columns')}</legend>
        {column('date', mapping.date, (v) => onChange({ ...mapping, date: v }), true)}
        {amountColumns}
        {OPTIONAL_COLUMNS.map((key) => column(key, mapping[key], (v) => onChange({ ...mapping, [key]: v < 0 ? null : v }), false))}
      </fieldset>
      {preview && !preview.ok && <p role="alert" className={`rounded-control border p-3 text-body ${TONE_CLASSES.bad}`} data-testid="bank-table-error">{errorText(tAll, preview.error)}</p>}
      {preview?.ok && (
        <section className="flex flex-col gap-2" data-testid="bank-table-preview">
          <h3 className="text-body font-semibold">{t('upload.preview')}</h3>
          {preview.data.statement.lines.slice(0, PREVIEW_ROWS).map((l, i) => (
            <ListCard key={`${l.date}-${i}`} title={l.name ?? '—'} meta={[formatDate(l.date), l.purpose].filter(Boolean).join(' · ')}
              value={`${l.direction === 'out' ? '−' : '+'}${formatMoney(l.amount, { locale, symbol: currencySymbol })}`} />
          ))}
          {preview.data.skipped > 0 && <p className="text-small text-ink-muted" data-testid="bank-table-skipped">{t('upload.skipped', { count: preview.data.skipped })}</p>}
        </section>
      )}
    </div>
  );
}
