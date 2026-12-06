import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { listSuggestions, SUGGESTION_STATUSES, type SuggestionStatus } from '@/domain/feedback';
import { ListError } from '@/ui/feedback/ListError';
import { SuggestionAdminCard } from '@/ui/feedback/SuggestionAdminCard';
import { adminCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { Screen } from '@/ui/kit/Screen';
import { Tabs } from '@/ui/kit/Tabs';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { SectionTabs } from '@/ui/nav/SectionTabs';
import { filtersToQuery } from '@/ui/table/query';
import { ExportMenu } from './ExportMenu';

type Search = { status?: string; cursor?: string };
const isStatus = (value: string | undefined): value is SuggestionStatus => SUGGESTION_STATUSES.includes(value as SuggestionStatus);

/** Предложения у админа (истории 103, 104): «новые» сверху, фильтр по статусу, статус и ответ, выгрузка в Excel. */
export default async function AdminSuggestionsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const sp = await searchParams;
  const status = isStatus(sp.status) ? sp.status : undefined;
  const [page, settings, t] = await Promise.all([
    listSuggestions(ctx, { status: status ? [status] : undefined, cursor: sp.cursor || null }), getSettings(), getTranslations()]);
  const items = page.ok ? page.data.items : [];
  const nextCursor = page.ok ? page.data.nextCursor : null;
  const moreHref = nextCursor ? `/a/suggestions?${new URLSearchParams({ ...(status ? { status } : {}), cursor: nextCursor })}` : null;
  const exportHref = `/api/reports/suggestions/export?${filtersToQuery(status ? { status } : {})}`;

  const tabHref = (value: string) => (value ? `/a/suggestions?status=${value}` : '/a/suggestions');
  const tabs = [{ id: 'all', label: t('feedback.admin.all'), href: tabHref('') },
    ...SUGGESTION_STATUSES.map((s) => ({ id: s, label: t(`common.suggestionStatus.${s}`), href: tabHref(s) }))];
  return (
    <Screen titleKey="feedback.admin.title">
      <SectionTabs />
      <div className="mb-4 flex items-center justify-between gap-2">
        <Tabs tabs={tabs} activeId={status ?? 'all'} />
        <ExportMenu href={exportHref} />
      </div>
      {!page.ok ? <ListError message={t('feedback.listError')} resetHref={status ? `/a/suggestions?status=${status}` : '/a/suggestions'} resetLabel={t('feedback.listReset')} /> : items.length === 0 ? <EmptyState titleKey="feedback.admin.empty" /> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {items.map((s) => <SuggestionAdminCard key={s.id} suggestion={s} timeZone={settings.timezone} />)}
        </div>
      )}
      {moreHref && <Link href={moreHref} className={`mt-4 ${SECONDARY_BUTTON}`}>{t('feedback.admin.more')}</Link>}
    </Screen>
  );
}
