import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { listReports } from '@/domain/reports';
import { adminCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { Screen } from '@/ui/kit/Screen';

/** Список отчётов, доступных админу: только те, у которых уже есть запрос (§12). */
export default async function ReportsPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const t = await getTranslations();
  const reports = listReports(ctx);
  return (
    <Screen titleKey="reports.list.title">
      {reports.length === 0 ? (
        <EmptyState titleKey="reports.list.empty" />
      ) : (
        <ul className="space-y-2">
          {reports.map((r) => (
            <li key={r.id}>
              <Link href={`/a/reports/${r.id}`} className="flex min-h-12 items-center rounded-xl border border-gray-200 bg-white px-4 text-base font-medium">
                {t(r.titleKey)}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
