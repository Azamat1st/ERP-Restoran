import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { listReportGroups, REPORT_GROUPS, type ReportGroup } from '@/domain/reports';
import { networkCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { Screen } from '@/ui/kit/Screen';
import { SectionTabs } from '@/ui/nav/SectionTabs';

const isGroup = (v: string | undefined): v is ReportGroup => (REPORT_GROUPS as readonly string[]).includes(v ?? '');

/**
 * «Руководителям» (U-20, M-92): отчёты по группам `REPORT_GROUPS`, внутри — по алфавиту языка. `?group=` оставляет одну группу
 * («Склады и товары → Отчёты»). Журнал, тревоги, предложения, справочники и «Мои …» сюда не входят — у них свои разделы.
 */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ group?: string }> }) {
  const ctx = await networkCtx();
  if (!ctx) return null;
  const { group } = await searchParams;
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const collator = new Intl.Collator(locale);
  const groups = listReportGroups(ctx).filter((g) => !isGroup(group) || g.group === group);
  return (
    <Screen>
      <SectionTabs />
      {groups.length === 0 ? <EmptyState titleKey="reports.list.empty" /> : (
        <div className="flex flex-col gap-6">
          {groups.map((g) => (
            <section key={g.group} aria-labelledby={`group-${g.group}`} data-testid={`report-group-${g.group}`} className="flex flex-col gap-2">
              <h2 id={`group-${g.group}`} className="text-label uppercase text-ink-muted">{t(`overview.groups.${g.group}`)}</h2>
              <ul className="flex flex-col gap-2">
                {[...g.reports].sort((a, b) => collator.compare(t(a.titleKey), t(b.titleKey))).map((r) => (
                  <li key={r.id}>
                    <Link href={`/a/reports/${r.id}`} className="flex min-h-row items-center rounded-card bg-white px-4 text-body font-semibold text-ink">{t(r.titleKey)}</Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Screen>
  );
}
