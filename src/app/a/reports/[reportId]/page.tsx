import { notFound } from 'next/navigation';
import { getReportMeta, REPORT_IDS, type ReportId } from '@/domain/reports';
import { networkCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { SectionTabs } from '@/ui/nav/SectionTabs';
import { DataTable } from '@/ui/table/DataTable';
import { PeriodPresets } from '@/ui/table/PeriodPresets';
import { filtersToQuery, queryToFilters } from '@/ui/table/query';

const isReportId = (id: string): id is ReportId => (REPORT_IDS as readonly string[]).includes(id);

/** Один отчёт: DataTable с фильтрами и выгрузкой; отчёт без запроса — 404. */
type SearchParams = Record<string, string | string[] | undefined>;

export default async function ReportPage({ params, searchParams }: { params: Promise<{ reportId: string }>; searchParams: Promise<SearchParams> }) {
  const ctx = await networkCtx();
  if (!ctx) return null;
  const [{ reportId }, sp] = await Promise.all([params, searchParams]);
  const initialFilters = queryToFilters(new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))));
  if (!isReportId(reportId)) notFound();
  const meta = getReportMeta(ctx, { reportId });
  if (!meta.ok) {
    if (meta.error.code === 'FORBIDDEN') return <NoAccess />;
    notFound();
  }
  const presetFilter = meta.data.periodPresets ? meta.data.filters.find((f) => f.type === 'period') : undefined;
  return (
    <Screen titleKey={meta.data.titleKey} backHref="/a/reports">
      <SectionTabs />
      {presetFilter && <PeriodPresets now={ctx.now} filterId={presetFilter.id} />}
      {/* key по фильтрам адреса: кнопка периода ведёт на тот же маршрут, состояние таблицы обязано сброситься. */}
      <DataTable key={filtersToQuery(initialFilters).toString()} reportId={reportId} initialFilters={initialFilters} />
    </Screen>
  );
}
