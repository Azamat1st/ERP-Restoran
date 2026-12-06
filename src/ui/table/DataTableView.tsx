'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment, type ReactNode, useCallback, useRef, useState } from 'react';
import type { Locale } from '@/domain/platform/types';
import { formatDate } from '@/i18n/format';
import type { ColumnDef, FilterDef, ReportId, ReportPage, Row } from '@/domain/reports/types';
import { Chip } from '@/ui/kit/Chip';
import { EmptyState } from '@/ui/kit/EmptyState';
import { FieldError } from '@/ui/kit/FieldError';
import { FilterSheet } from '@/ui/kit/FilterSheet';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Icon } from '@/ui/kit/Icon';
import { OverflowMenu } from '@/ui/kit/OverflowMenu';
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

/** На компьютере в таблице не больше семи колонок; остальные — в раскрытии строки (U-29). */
const TABLE_COLUMNS_MAX = 7;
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

function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined || value === '' || value === false) return true;
  if (typeof value === 'object') {
    const range = value as Range;
    return !range.from && !range.to;
  }
  return false;
}

/** Значение «фильтр снят» для поля этого вида. */
const clearedValue = (def: FilterDef): unknown => (def.type === 'period' || def.type === 'datetimeRange' ? {} : def.type === 'flag' ? false : null);

type AppliedChip = { id: string; label: string };

/** Конец периода для чипа: «2026-12-05» → «05.12.2026», «2026-12-05T09:30» → «05.12.2026 09:30»; сырой ISO на экран не идёт. */
function formatRangeEnd(value: string): string {
  const [day, time] = value.split('T');
  return time ? `${formatDate(day)} ${time.slice(0, 5)}` : formatDate(day);
}

/** Чипы применённых фильтров: «Точка: Склад», «Период: 01.12 – 05.12». Поиск (text) — в своём поле, не чип. */
function appliedChips(defs: FilterDef[], applied: Filters, options: FilterOptions, t: CellEnv['t']): AppliedChip[] {
  return defs.flatMap((def) => {
    const value = applied[def.id];
    if (def.type === 'text' || isEmptyValue(value)) return [];
    const name = t(def.labelKey);
    if (def.type === 'flag') return [{ id: def.id, label: name }];
    if (def.type === 'period' || def.type === 'datetimeRange') {
      const range = value as Range;
      return [{ id: def.id, label: `${name}: ${[range.from, range.to].filter(Boolean).map((v) => formatRangeEnd(v as string)).join(' – ')}` }];
    }
    const choices = def.options ? def.options.map((v) => ({ value: v, label: def.enumKey ? t(`${def.enumKey}.${v}`) : v })) : (options[def.type] ?? []);
    const shown = choices.find((o) => o.value === String(value))?.label ?? String(value);
    return [{ id: def.id, label: `${name}: ${shown}` }];
  });
}

/**
 * Клиентская часть DataTable: поиск над данными, «Фильтры (N)» → лист, чипы применённых, «⋯» с Excel, счётчик строк,
 * подгрузка по курсору (useSubmit кита). От 1024 px — таблица D·Nur, уже — карточки без прокрутки вбок.
 */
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
  // Скрытый фильтр (из ссылки «N закупок») не показываем ни полем, ни чипом; адрес и запрос его хранят, «Сбросить» не снимает.
  const shown = filters.filter((f) => !f.hidden);
  const kept = Object.fromEntries(filters.filter((f) => f.hidden).map((f) => [f.id, applied[f.id]]));
  const search = shown.find((f) => f.type === 'text');
  const sheetFilters = shown.filter((f) => f.type !== 'text');
  const chips = appliedChips(sheetFilters, applied, options, t);
  const removeChip = (id: string) => {
    const def = sheetFilters.find((f) => f.id === id);
    if (!def) return;
    const next = { ...applied, [id]: clearedValue(def) };
    setDraft(next);
    load(next, null);
  };

  return (
    <section className="space-y-3" data-testid={`table-${reportId}`}>
      <div className="flex flex-wrap items-center gap-2">
        {search && (
          <form
            role="search"
            className="relative min-w-48 flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              load(draft, null);
            }}
          >
            <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              enterKeyHint="search"
              data-tour="search"
              aria-label={t(search.labelKey)}
              placeholder={t(search.labelKey)}
              className={`${INPUT} pl-10`}
              value={String(draft[search.id] ?? '')}
              onChange={(e) => set(search.id, e.target.value)}
            />
            <FieldError messageKey={loading.fieldError(search.id)} />
          </form>
        )}
        {sheetFilters.length > 0 && (
          <FilterSheet
            appliedCount={chips.length}
            busy={busy}
            onApply={() => load(draft, null)}
            onReset={() => {
              setDraft({ ...defaultFilters, ...kept });
              load({ ...defaultFilters, ...kept }, null);
            }}
          >
            {sheetFilters.map((f) => (
              <FilterField key={f.id} def={f} value={draft[f.id]} options={options[f.type] ?? []} errorKey={loading.fieldError(f.id)} onChange={(v) => set(f.id, v)} />
            ))}
          </FilterSheet>
        )}
        <OverflowMenu
          items={[{ id: 'export', icon: 'download', label: t(exporting ? 'reports.table.exporting' : 'reports.table.export'), disabled: exporting, onSelect: () => void exportXlsx() }]}
        />
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {chips.map((chip) => (
            <Chip key={chip.id} label={chip.label} onRemove={() => removeChip(chip.id)} />
          ))}
        </div>
      )}
      <FormStatus state={loading.state} onRetry={loading.retry} />
      {exportErrorKey && <p role="alert" className="text-body font-semibold text-red-text">{t(exportErrorKey)}</p>}
      {page.rows.length === 0 ? (
        <EmptyState titleKey={emptyKey} />
      ) : (
        <>
          <p className="text-small text-ink-muted" data-testid="row-count">{t('kit.table.rows', { count: page.rows.length })}{page.nextCursor ? '+' : ''}</p>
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
  const label = <span className="mb-1 block text-small font-semibold text-ink">{t(def.labelKey)}</span>;
  const error = <FieldError messageKey={errorKey} />;
  if (def.type === 'flag') {
    return (
      <label className="flex min-h-tap items-center gap-3 text-body">
        <input type="checkbox" className="size-6 accent-black" checked={value === true || value === '1'} onChange={(e) => onChange(e.target.checked)} />
        {t(def.labelKey)}
      </label>
    );
  }
  if (def.type === 'period' || def.type === 'datetimeRange') {
    const range = (value ?? {}) as Range;
    const type = def.type === 'period' ? 'date' : 'datetime-local';
    return (
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-small font-semibold text-ink">{t(def.labelKey)}</legend>
        <label className="text-small text-ink-muted">{t('reports.table.from')}
          <input type={type} className={INPUT} value={range.from ?? ''} onChange={(e) => onChange({ ...range, from: e.target.value })} />
        </label>
        <label className="text-small text-ink-muted">{t('reports.table.to')}
          <input type={type} className={INPUT} value={range.to ?? ''} onChange={(e) => onChange({ ...range, to: e.target.value })} />
        </label>
        {error}
      </fieldset>
    );
  }
  const choices = def.options ? def.options.map((v) => ({ value: v, label: def.enumKey ? t(`${def.enumKey}.${v}`) : v })) : options;
  return (
    <label className="block">{label}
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
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const shown = columns.slice(0, TABLE_COLUMNS_MAX);
  const hidden = columns.slice(TABLE_COLUMNS_MAX);
  const cell = (c: ColumnDef) => `px-2 py-2.5 ${isNumeric(c) ? 'text-right tabular-nums' : 'text-left'}`;
  const toggle = (key: string) =>
    setOpenRows((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div className="hidden overflow-x-auto lg:block">
      <table className="w-full text-body">
        <thead>
          <tr>
            {shown.map((c) => <th key={c.id} scope="col" className={`${cell(c)} whitespace-nowrap text-small font-medium text-ink-muted`}>{env.t(c.labelKey)}</th>)}
            {hidden.length > 0 && <th scope="col" className="w-12" />}
          </tr>
        </thead>
        {rows.map((row, i) => {
            const key = rowKey(row, i);
            const open = openRows.has(key);
            return (
              <tbody key={key}>
                <tr className="border-t border-line-grid" data-tour={i === 0 ? 'first-row' : undefined}>
                  {shown.map((c, j) => <td key={c.id} className={cell(c)}>{j === 0 ? headCell(c, row, env, linkFor) : renderCell(c, row, env)}</td>)}
                  {hidden.length > 0 && (
                    <td className="px-2 py-1 text-right">
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-label={env.t(open ? 'kit.table.less' : 'kit.table.more')}
                        onClick={() => toggle(key)}
                        className="inline-flex size-tap items-center justify-center rounded-full text-ink-muted"
                      >
                        <Icon name="chevron-down" size={18} className={open ? 'rotate-180' : undefined} />
                      </button>
                    </td>
                  )}
                </tr>
                {open && (
                  <tr>
                    <td colSpan={shown.length + 1} className="px-2 pb-3">
                      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-small">
                        {hidden.map((c) => (
                          <div key={c.id} className="flex justify-between gap-3">
                            <dt className="text-ink-muted">{env.t(c.labelKey)}</dt>
                            <dd className="text-right tabular-nums">{renderCell(c, row, env)}</dd>
                          </div>
                        ))}
                      </dl>
                    </td>
                  </tr>
                )}
              </tbody>
            );
          })}
        {totals && (
          <tfoot>
            <tr className="border-t border-line font-semibold">
              {shown.map((c, i) => <td key={c.id} className={cell(c)}>{i === 0 ? env.t('reports.table.totals') : c.totals ? renderCell(c, totals, env) : null}</td>)}
              {hidden.length > 0 && <td />}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

const joinMeta = (cells: ReactNode[]): ReactNode => cells.map((m, k) => <Fragment key={k}>{k > 0 && ' · '}<span>{m}</span></Fragment>);

/** Телефон: строка таблицы — карточка. Название и главное число сверху, пара колонок под ними, остальное — «Подробнее». */
function Cards({ columns, rows, totals, env, linkFor }: BodyProps) {
  const [head, ...rest] = columns;
  const figure = rest.find(isNumeric);
  const others = rest.filter((c) => c !== figure);
  const meta = others.slice(0, 2);
  const extra = others.slice(2);
  return (
    <div role="list" className="space-y-2 lg:hidden">
      {rows.map((row, i) => {
        // Число без подписи на телефоне ничего не говорит: у числовых колонок в строке стоит название.
        const metaLine = meta.map((c) => (isNumeric(c) ? <>{env.t(c.labelKey)}: {renderCell(c, row, env)}</> : renderCell(c, row, env)));
        return (
          <div role="listitem" key={rowKey(row, i)}>
            <CardWithDetails
              tourId={i === 0 ? 'first-row' : undefined}
              title={headCell(head, row, env, linkFor)}
              meta={joinMeta(metaLine)}
              value={figure ? renderCell(figure, row, env) : null}
              valueLabel={figure ? env.t(figure.labelKey) : undefined}
              details={extra.map((c) => ({ id: c.id, label: env.t(c.labelKey), value: renderCell(c, row, env) }))}
              moreLabel={env.t('kit.table.more')}
              lessLabel={env.t('kit.table.less')}
            />
          </div>
        );
      })}
      {totals && (
        <div className="rounded-card bg-grey-tag p-4 text-body font-semibold">
          <p>{env.t('reports.table.totals')}</p>
          {columns.filter((c) => c.totals).map((c) => (
            <div key={c.id} className="flex justify-between gap-3"><span>{env.t(c.labelKey)}</span><span>{renderCell(c, totals, env)}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

type Detail = { id: string; label: string; value: ReactNode };

function CardWithDetails({ title, meta, value, valueLabel, details, moreLabel, lessLabel, tourId }: {
  title: ReactNode; meta: ReactNode; value: ReactNode; valueLabel?: string; details: Detail[]; moreLabel: string; lessLabel: string; tourId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-card bg-white p-4" data-tour={tourId}>
      <div className="flex min-h-row items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-body font-semibold">{title}</p>
          <p className="text-small text-ink-muted">{meta}</p>
        </div>
        {value !== null && (
          <div className="shrink-0 text-right">
            <p className="text-body font-semibold tabular-nums">{value}</p>
            {valueLabel && <p className="text-small text-ink-muted">{valueLabel}</p>}
          </div>
        )}
      </div>
      {details.length > 0 && (
        <>
          {open && (
            <dl className="mt-2 space-y-1">
              {details.map((d) => (
                <div key={d.id} className="flex justify-between gap-3 text-small">
                  <dt className="text-ink-muted">{d.label}</dt>
                  <dd className="text-right">{d.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-1 inline-flex min-h-tap items-center gap-1 text-small font-semibold text-ink-muted">
            {open ? lessLabel : moreLabel}
            <Icon name="chevron-down" size={16} className={open ? 'rotate-180' : undefined} />
          </button>
        </>
      )}
    </div>
  );
}
