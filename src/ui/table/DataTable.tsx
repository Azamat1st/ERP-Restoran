import { localDateIn } from '@/domain/platform/businessDay';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listLocations, listProducts, listSuppliers } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import type { Ctx, Locale, Result } from '@/domain/platform/types';
import { type FilterDef, getReportMeta, REPORTS, type ReportId, runReport } from '@/domain/reports';
import { currentCtx } from '@/ui/identity/server';
import { DataTableView, type FilterOptions, type Option } from './DataTableView';

const pick = <T,>(result: Result<T[]> | null, map: (item: T) => Option): Option[] => (result?.ok ? result.data.map(map) : []);

/** Варианты фильтров «Точка», «Товар», «Поставщик», «Сотрудник» — только те, что есть у отчёта. */
async function optionsFor(ctx: Ctx, filters: FilterDef[]): Promise<FilterOptions> {
  const has = (type: FilterDef['type']) => filters.some((f) => f.type === type);
  const [locations, products, suppliers, people] = await Promise.all([
    has('location') ? listLocations(ctx, {}) : null,
    has('product') ? listProducts(ctx, {}) : null,
    has('supplier') ? listSuppliers(ctx, {}) : null,
    has('person') ? listUsers(ctx, {}) : null,
  ]);
  return {
    location: pick(locations, (l) => ({ value: l.id, label: l.name })),
    product: pick(products, (p) => ({ value: p.id, label: p.name })),
    supplier: pick(suppliers, (s) => ({ value: s.id, label: s.name })),
    person: pick(people, (u) => ({ value: u.id, label: u.fullName })),
  };
}

/** Обязательный период по умолчанию — текущий месяц в часовом поясе бизнеса. */
function withDefaults(filters: FilterDef[], given: Record<string, unknown>, now: Date, timeZone: string): Record<string, unknown> {
  const today = localDateIn(now, timeZone);
  const values = { ...given };
  for (const f of filters) {
    if (f.type === 'period' && f.required && !values[f.id]) values[f.id] = { from: `${today.slice(0, 8)}01`, to: today };
  }
  return values;
}

/**
 * Таблица любого отчёта (§13 DataTable): колонки и фильтры из REPORTS, первая страница с сервера, подгрузка по курсору,
 * карточки уже 1024 px, фильтры в листе, Excel в «⋯», поиск над данными. Фильтр «Точка» скрыт, если область сервера уже закрепила точку.
 */
type DataTableProps = {
  reportId: ReportId;
  initialFilters?: Record<string, unknown>;
  /** Ссылка правки из первой ячейки строки: к адресу дописывается id строки. */
  editHref?: string;
};

export async function DataTable({ reportId, initialFilters = {}, editHref }: DataTableProps) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [locale, settings] = await Promise.all([getLocale() as Promise<Locale>, getSettings()]);
  const meta = getReportMeta(ctx, { reportId });
  if (!meta.ok) return <NotAvailable locale={locale} />;
  const fixedLocation = Boolean(REPORTS[reportId].scope(ctx.actor)?.locationId);
  const filters = meta.data.filters.filter((f) => !(fixedLocation && f.type === 'location'));
  const initial = withDefaults(filters, initialFilters, ctx.now, settings.timezone);
  const defaults = withDefaults(filters, {}, ctx.now, settings.timezone); // «Сбросить» — к умолчаниям отчёта, а не к адресу
  const [first, options] = await Promise.all([runReport(ctx, { reportId, filters: initial }), optionsFor(ctx, filters)]);
  if (!first.ok) return <NotAvailable locale={locale} />;
  return (
    <DataTableView reportId={reportId} columns={meta.data.columns} filters={filters} options={options} initialFilters={initial} defaultFilters={defaults}
      first={first.data} timeZone={settings.timezone} symbol={settings.currencySymbol} editHref={editHref} />
  );
}

async function NotAvailable({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale });
  return <p className="py-6 text-center text-body text-ink-muted">{t('reports.table.notAvailable')}</p>;
}
