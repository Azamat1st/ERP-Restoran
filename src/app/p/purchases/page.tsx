import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';
import { queryToFilters } from '@/ui/table/query';
import { purchaserAccess } from '../access';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** «Мои закупки» — отчёт my_purchases: фильтр статуса и метки; область — только свои (запрос фильтрует по автору). */
export default async function MyPurchasesPage({ searchParams }: { searchParams: SearchParams }) {
  const access = await purchaserAccess();
  if (!access.ok) return null;
  const sp = await searchParams;
  const params = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])));
  return (
    <Screen titleKey="purchasing.ui.purchases.title" backHref="/p">
      <DataTable reportId="my_purchases" initialFilters={queryToFilters(params)} />
    </Screen>
  );
}
