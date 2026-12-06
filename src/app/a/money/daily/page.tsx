import { addDays, listManagerCash } from '@/domain/cash';
import { getSettings, listLocations } from '@/domain/catalog';
import { can } from '@/domain/identity';
import { localDateIn } from '@/domain/platform';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';
import { SpotCheck } from './SpotCheck';

type SearchParams = Record<string, string | string[] | undefined>;

/** Ежедневные отчёты сети (M-23, M-26): по умолчанию вчерашний день, `?status=` и период — в фильтрах; «Внезапная проверка» кассы. */
export default async function NetworkDailyPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (!can(ctx.actor, 'cash.report.check')) return <NoAccess />;
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const given = queryToFilters(new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))));
  const yesterday = addDays(localDateIn(ctx.now, settings.timezone), -1);
  const initialFilters = given.period ? given : { ...given, period: { from: yesterday, to: yesterday } };
  const canAudit = can(ctx.actor, 'cash.audit.run');
  const [points, managers] = canAudit ? await Promise.all([listLocations(ctx, { activeOnly: true, types: ['restaurant', 'market'] }), listManagerCash(ctx)]) : [null, null];
  return (
    <Screen titleKey="nav.daily">
      <div className="flex flex-col gap-4">
        <DataTable reportId="daily_reports" initialFilters={initialFilters} editHref="/money/report" />
        {canAudit && <SpotCheck currencySymbol={settings.currencySymbol} points={points?.ok ? points.data.map((p) => ({ id: p.id, label: p.name })) : []}
          managers={managers?.ok ? managers.data.map((m) => ({ id: m.userId, label: m.name })) : []} />}
      </div>
    </Screen>
  );
}
