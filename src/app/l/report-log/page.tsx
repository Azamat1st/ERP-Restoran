import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';

type SearchParams = Record<string, string | string[] | undefined>;

/** «Журнал отчётов» (M-25): архив ежедневных отчётов — статус, кто и когда сдал, касса, правка, выгрузка в xlsx; управляющий видит только свою точку. */
export default async function ReportLogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const sp = await searchParams;
  const initialFilters = queryToFilters(new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))));
  return (
    <Screen titleKey="nav.reportLog">
      <DataTable reportId="daily_reports" initialFilters={initialFilters} editHref="/money/report" />
    </Screen>
  );
}
