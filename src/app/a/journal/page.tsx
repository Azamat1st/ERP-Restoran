import { getReportMeta } from '@/domain/reports';
import { adminCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { SectionTabs } from '@/ui/nav/SectionTabs';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';

type SearchParams = Record<string, string | string[] | undefined>;

/** Журнал (§12, история 83): отчёт journal с фильтрами из адреса (`?location=…&interval_from=…&interval_to=…`); только админ. */
export default async function JournalPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const sp = await searchParams;
  const meta = getReportMeta(ctx, { reportId: 'journal' });
  if (!meta.ok) return <NoAccess />;
  const initialFilters = queryToFilters(new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : []))));
  return (
    <Screen titleKey={meta.data.titleKey}>
      <SectionTabs />
      <DataTable reportId="journal" initialFilters={initialFilters} />
    </Screen>
  );
}
