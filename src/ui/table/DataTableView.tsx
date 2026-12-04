'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import type { Locale } from '@/domain/platform/types';
import type { ColumnDef, FilterDef, ReportId, ReportPage, Row } from '@/domain/reports/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { loadReportPageAction } from './actions';
import { type CellEnv, renderCell } from './cells';
import { downloadReport } from './download';
import { filtersToQuery } from './query';

export type Option = { value: string; label: string };
export type FilterOptions = Partial<Record<FilterDef['type'], Option[]>>;
type Filters = Record<string, unknown>;
type Range = { from?: string; to?: string };
type Props = { reportId: ReportId; columns: ColumnDef[]; filters: FilterDef[]; options: FilterOptions; initialFilters: Filters; defaultFilters: Filters;
  first: ReportPage; timeZone: string; symbol: string; editHref?: string };

const ALL_KEY: Partial<Record<FilterDef['type'], string>> = { location: 'reports.table.allLocations', product: 'reports.table.allProducts' };
const rowKey = (row: Row, i: number) => String(row.id ?? row.rowId ?? i);

/** Применённые фильтры — в адрес (history.replaceState, без запроса к серверу); чужие параметры адреса не трогаем. */
function syncUrl(defs: FilterDef[], applied: Filters): void {
  const params = new URLSearchParams(window.location.search);
  for (const f of defs) [f.id, `${f.id}_from`, `${f.id}_to`].forEach((key) => params.delete(key));
  filtersToQuery(applied).forEach((value, key) => params.set(key, value));
  const query = params.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
}

/** Клиентская часть DataTable: фильтры, подгрузка по курсору (useSubmit кита), таблица от 640 px и карточки уже, выгрузка в Excel. */
export function DataTableView({ reportId, columns, filters, options, initialFilters, defaultFilters, first, timeZone, symbol, editHref }: Props) {
  const t = useTranslations();
  const env: CellEnv = { t, locale: useLocale() as Locale, timeZone, symbol };
  const [draft, setDraft] = useState<Filters>(initialFilters);
  const [applied, setApplied] = useState<Filters>(initialFilters);
  const [page, setPage] = useState<ReportPage>(first);
  const [exportErrorKey, setExportErrorKey] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Сервер прислал новую первую страницу (запись в справочнике) — показываем её вместо прежней.
  const [source, setSource] = useState<ReportPage>(first);
  if (source !== first) {
    setSource(first);
    setPage(first);
    setDraft(initialFilters);
    setApplied(initialFilters);
  }

  // Запрос страницы: новые фильтры (cursor = null) или продолжение; «Повторить» в FormStatus шлёт тот же запрос.
  const request = useRef<{ filters: Filters; cursor: string | null }>({ filters: initialFilters, cursor: null });
  const send = useCallback(() => loadReportPageAction(reportId, request.current.filters, request.current.cursor), [reportId]);
  const onDone = useCallback((data: ReportPage) => {
    const { filters: next, cursor } = request.current;
    setApplied(next);
    setPage((prev) => (cursor ? { ...data, rows: [...prev.rows, ...data.rows] } : data));
    if (!cursor) syncUrl(filters, next);
  }, [filters]);
  const loading = useSubmit(send, { onDone });
  const busy = loading.state.kind === 'sending';
  const load = (next: Filters, cursor: string | null) => {
    request.current = { filters: next, cursor };
    void loading.submit();
  };

  async function exportXlsx() {
    setExporting(true);
    setExportErrorKey(await downloadReport(reportId, applied));
    setExporting(false);
  }

  const emptyKey = filters.some((f) => f.type === 'period') ? 'reports.table.noData' : 'reports.table.empty';
  const set = (id: string, value: unknown) => setDraft((d) => ({ ...d, [id]: value }));
  // Ссылка правки несёт применённые фильтры: после «Сохранить» сервер нарисует таблицу с ними же.
  const linkFor = editHref ? (id: string) => {
    const params = filtersToQuery(applied);
    params.set('edit', id);
    return `${editHref}?${params.toString()}`;
  } : undefined;
  const body = { columns, rows: page.rows, totals: page.totals, env, linkFor };

  return (
    <section className="space-y-3" data-testid={`table-${reportId}`}>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); load(draft, null); }}>
        {filters.map((f) => (
          <FilterField key={f.id} def={f} value={draft[f.id]} options={options[f.type] ?? []} errorKey={loading.fieldError(f.id)} onChange={(v) => set(f.id, v)} />
        ))}
        {filters.length > 0 && (
          <>
            <button type="submit" disabled={busy} className={SECONDARY_BUTTON}>{t('reports.table.apply')}</button>
            <button type="button" disabled={busy} className={SECONDARY_BUTTON} onClick={() => { setDraft(defaultFilters); load(defaultFilters, null); }}>
              {t('reports.table.reset')}
            </button>
          </>
        )}
        <button type="button" disabled={exporting} className={`${SECONDARY_BUTTON} ml-auto`} onClick={() => void exportXlsx()}>
          {t(exporting ? 'reports.table.exporting' : 'reports.table.export')}
        </button>
      </form>
      <FormStatus state={loading.state} onRetry={loading.retry} />
      {exportErrorKey && <p role="alert" className="text-base font-semibold text-red-700">{t(exportErrorKey)}</p>}
      {page.rows.length === 0 ? (
        <p className="py-6 text-center text-lg text-gray-600">{t(emptyKey)}</p>
      ) : (
        <>
          <WideTable {...body} />
          <Cards {...body} />
        </>
      )}
      {page.nextCursor && (
        <button type="button" disabled={busy} className={`${SECONDARY_BUTTON} w-full`} onClick={() => load(applied, page.nextCursor)}>
          {t('reports.table.loadMore')}
        </button>
      )}
    </section>
  );
}

type FieldProps = { def: FilterDef; value: unknown; options: Option[]; errorKey: string | null; onChange: (v: unknown) => void };

function FilterField({ def, value, options, errorKey, onChange }: FieldProps) {
  const t = useTranslations();
  const label = <span className="block text-base text-gray-700">{t(def.labelKey)}</span>;
  const error = <FieldError messageKey={errorKey} />;
  if (def.type === 'flag') {
    return (
      <label className="flex min-h-12 items-center gap-2 text-base">
        <input type="checkbox" className="size-5" checked={value === true || value === '1'} onChange={(e) => onChange(e.target.checked)} />
        {t(def.labelKey)}
      </label>
    );
  }
  if (def.type === 'period' || def.type === 'datetimeRange') {
    const range = (value ?? {}) as Range;
    const type = def.type === 'period' ? 'date' : 'datetime-local';
    return (
      <fieldset className="flex flex-wrap items-end gap-2">
        <legend className="text-base text-gray-700">{t(def.labelKey)}</legend>
        <label className="text-base">{t('reports.table.from')}
          <input type={type} className={INPUT} value={range.from ?? ''} onChange={(e) => onChange({ ...range, from: e.target.value })} />
        </label>
        <label className="text-base">{t('reports.table.to')}
          <input type={type} className={INPUT} value={range.to ?? ''} onChange={(e) => onChange({ ...range, to: e.target.value })} />
        </label>
        {error}
      </fieldset>
    );
  }
  if (def.type === 'text') {
    return (
      <label className="min-w-40 flex-1">{label}
        <input type="search" className={INPUT} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />{error}
      </label>
    );
  }
  const choices = def.options ? def.options.map((v) => ({ value: v, label: def.enumKey ? t(`${def.enumKey}.${v}`) : v })) : options;
  return (
    <label className="min-w-40 flex-1">{label}
      <select className={INPUT} value={String(value ?? '')} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{t(ALL_KEY[def.type] ?? 'reports.table.all')}</option>
        {choices.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {error}
    </label>
  );
}

type BodyProps = { columns: ColumnDef[]; rows: Row[]; totals: Row | null; env: CellEnv; linkFor?: (id: string) => string };
const isNumeric = (c: ColumnDef) => ['number', 'qty', 'money', 'percent'].includes(c.type);

/** Первая ячейка строки — ссылка на правку, если экран её дал. */
function headCell(col: ColumnDef, row: Row, env: CellEnv, linkFor?: (id: string) => string): ReactNode {
  const content = renderCell(col, row, env);
  if (!linkFor || row.id === undefined || row.id === null) return content;
  return <Link href={linkFor(String(row.id))} className="font-semibold underline">{content}</Link>;
}

function WideTable({ columns, rows, totals, env, linkFor }: BodyProps) {
  const cell = (c: ColumnDef) => `border-b border-gray-200 px-3 py-2 ${isNumeric(c) ? 'text-right tabular-nums' : 'text-left'}`;
  return (
    <div className="hidden overflow-x-auto sm:block">
      <table className="w-full text-base">
        <thead>
          <tr>{columns.map((c) => <th key={c.id} scope="col" className={`${cell(c)} whitespace-nowrap font-semibold`}>{env.t(c.labelKey)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={rowKey(row, i)}>
              {columns.map((c, j) => <td key={c.id} className={cell(c)}>{j === 0 ? headCell(c, row, env, linkFor) : renderCell(c, row, env)}</td>)}
            </tr>
          ))}
        </tbody>
        {totals && (
          <tfoot>
            <tr className="font-semibold">
              {columns.map((c, i) => <td key={c.id} className={cell(c)}>{i === 0 ? env.t('reports.table.totals') : c.totals ? renderCell(c, totals, env) : null}</td>)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function Cards({ columns, rows, totals, env, linkFor }: BodyProps) {
  const [head, ...rest] = columns;
  return (
    <div role="list" className="space-y-2 sm:hidden">
      {rows.map((row, i) => (
        <div role="listitem" key={rowKey(row, i)} className="rounded-xl border border-gray-200 bg-white p-3">
          <p className="text-base font-semibold">{headCell(head, row, env, linkFor)}</p>
          <dl className="mt-1 space-y-1">
            {rest.map((c) => (
              <div key={c.id} className="flex justify-between gap-3 text-base">
                <dt className="text-gray-600">{env.t(c.labelKey)}</dt>
                <dd className="text-right">{renderCell(c, row, env)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      {totals && (
        <div className="rounded-xl border border-gray-300 bg-gray-50 p-3 text-base font-semibold">
          <p>{env.t('reports.table.totals')}</p>
          {columns.filter((c) => c.totals).map((c) => (
            <div key={c.id} className="flex justify-between gap-3"><span>{env.t(c.labelKey)}</span><span>{renderCell(c, totals, env)}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}
