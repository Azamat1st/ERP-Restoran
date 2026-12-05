import { notFound } from 'next/navigation';
import { getReportMeta } from '@/domain/reports';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';

type SearchParams = Record<string, string | string[] | undefined>;

/** «Сравнение ресторанов» (M-92): одно определение `locations_compare`, точки бок о бок. Денежные колонки допишет M21 в то же определение. */
export default async function ComparePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const sp = await searchParams;
  const meta = getReportMeta(ctx, { reportId: 'locations_compare' });
  if (!meta.ok) {
    if (meta.error.code === 'FORBIDDEN') return <NoAccess />;
    notFound();
  }
  const initialFilters = queryToFilters(new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))));
  return (
    <Screen>
      <DataTable reportId="locations_compare" initialFilters={initialFilters} />
    </Screen>
  );
}
