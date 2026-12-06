import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Отчёт `supplier_receipts` склада и цеха (U-46): без денег; учредитель «за точку» видит выбранную точку. */
export default async function PointReportPage({ searchParams }: { searchParams: SearchParams }) {
  const [ctx, sp] = await Promise.all([currentCtx(), searchParams]);
  if (!ctx?.actingLocationId) return null;
  const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])));
  return (
    <Screen backHref="/l">
      <DataTable reportId="supplier_receipts" initialFilters={{ location: ctx.actingLocationId, ...queryToFilters(params) }} />
    </Screen>
  );
}
