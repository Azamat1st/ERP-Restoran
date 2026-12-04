import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { listSuggestions, SUGGESTION_STATUSES, type SuggestionStatus } from '@/domain/feedback';
import { ListError } from '@/ui/feedback/ListError';
import { SuggestionAdminCard } from '@/ui/feedback/SuggestionAdminCard';
import { adminCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { Screen } from '@/ui/kit/Screen';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { filtersToQuery } from '@/ui/table/query';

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

  return (
    <Screen titleKey="feedback.admin.title">
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-base">{t('feedback.admin.filter')}</span>
          <select name="status" defaultValue={status ?? ''} className={INPUT}>
            <option value="">{t('feedback.admin.all')}</option>
            {SUGGESTION_STATUSES.map((s) => <option key={s} value={s}>{t(`common.suggestionStatus.${s}`)}</option>)}
          </select>
        </label>
        <button type="submit" className={SECONDARY_BUTTON}>{t('feedback.admin.apply')}</button>
        <a href={exportHref} className={SECONDARY_BUTTON}>{t('feedback.admin.export')}</a>
      </form>
      {!page.ok ? <ListError message={t('feedback.listError')} resetHref={status ? `/a/suggestions?status=${status}` : '/a/suggestions'} resetLabel={t('feedback.listReset')} /> : items.length === 0 ? <EmptyState titleKey="feedback.admin.empty" /> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {items.map((s) => <SuggestionAdminCard key={s.id} suggestion={s} timeZone={settings.timezone} />)}
        </div>
      )}
      {moreHref && <Link href={moreHref} className={`mt-4 ${SECONDARY_BUTTON}`}>{t('feedback.admin.more')}</Link>}
    </Screen>
  );
}
