import { getSettings } from '@/domain/catalog';
import { localDateIn } from '@/domain/platform';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Отчёт `location_daily` склада и цеха (U-46): без денег; учредитель «за точку» видит выбранную точку. */
export default async function PointReportPage({ searchParams }: { searchParams: SearchParams }) {
  const [ctx, sp, settings] = await Promise.all([currentCtx(), searchParams, getSettings()]);
  if (!ctx?.actingLocationId) return null;
  const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])));
  // Без выбора — сводка за сегодняшний день пояса бизнеса, а не за месяц.
  const today = localDateIn(ctx.now, settings.timezone);
  const given = queryToFilters(params);
  const filters = given.period ? given : { ...given, period: { from: today, to: today } };
  return (
    <Screen backHref="/l">
      <DataTable reportId="location_daily" initialFilters={{ location: ctx.actingLocationId, ...filters }} />
    </Screen>
  );
}
