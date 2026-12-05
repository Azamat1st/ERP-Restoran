import { currentCtx, homeFor } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** «История» (§12, §13): документы своей точки, у закупщика — свои; непринятые входящие — слепыми. Область ставит отчёт my_history. */
export default async function HistoryPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const sp = await searchParams;
  const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])));
  return (
    <Screen titleKey="movement.history.title" backHref={homeFor(ctx.actor.role)}>
      <DataTable reportId="my_history" initialFilters={queryToFilters(params)} />
    </Screen>
  );
}
