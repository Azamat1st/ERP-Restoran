import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { listMySuggestions } from '@/domain/feedback';
import { formatDateTime } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { ListError } from '@/ui/feedback/ListError';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { StatusBadge } from '@/ui/kit/StatusBadge';

/** «Мои предложения» (истории 101, 102, 104): свои и записанные мной от работников, статус и ответ админа. */
export default async function MySuggestionsPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (ctx.actor.role === 'admin') return <NoAccess />;
  const [list, settings, locale, t] = await Promise.all([listMySuggestions(ctx), getSettings(), getLocale(), getTranslations()]);
  const items = list.ok ? list.data : [];
  const at = (iso: string) => formatDateTime(iso, { locale: resolveLocale(locale), timeZone: settings.timezone });

  return (
    <Screen titleKey="feedback.mine.title" backHref="/profile">
      {!list.ok ? <ListError message={t('feedback.listError')} resetHref="/profile/suggestions" resetLabel={t('feedback.listReset')} /> : items.length === 0 ? <EmptyState titleKey="feedback.mine.empty" /> : (
        <ul className="flex flex-col gap-3">
          {items.map((s) => (
            <li key={s.id} data-testid="my-suggestion" className="flex flex-col gap-2 rounded-card border border-line p-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={s.status} kind="suggestion" />
                <span className="text-small text-ink-muted">{at(s.createdAt)}</span>
                {s.author.kind === 'worker' && <span className="text-body font-medium">{t('feedback.mine.fromWorker', { name: s.author.name })}</span>}
              </div>
              <p className="whitespace-pre-wrap break-words text-body">{s.text}</p>
              {s.reply && <p className="rounded-control bg-surface p-3 text-body">{t('feedback.mine.reply', { text: s.reply })}</p>}
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
