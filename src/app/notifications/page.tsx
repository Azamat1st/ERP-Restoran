import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { ALERT_TYPES, listMyExplanationRequests, listNotifications, type NotificationView } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { AlertCard } from '@/ui/alerts/AlertCard';
import { ActionButton } from '@/ui/identity/EntityForm';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { Screen } from '@/ui/kit/Screen';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { markAllReadAction } from './actions';

/** Уведомления внутри приложения (§11): сверху — тревоги, по которым спросили меня (поле «Объяснение»), ниже — список по 50. */
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { cursor } = await searchParams;
  const [t, locale, settings, page, asked] = await Promise.all([
    getTranslations(), getLocale(), getSettings(), listNotifications(ctx, { cursor: cursor || null }), listMyExplanationRequests(ctx),
  ]);
  const items = page.ok ? page.data.items : [];
  const at = (iso: string) => formatDateTime(iso, { locale: locale as Locale, timeZone: settings.timezone });
  const detail = (n: NotificationView) => {
    const type = typeof n.payload.type === 'string' && (ALERT_TYPES as readonly string[]).includes(n.payload.type) ? t(`alerts.type.${n.payload.type}`) : null;
    const question = typeof n.payload.question === 'string' && n.payload.question ? n.payload.question : null;
    return [type, question].filter(Boolean).join(' · ');
  };

  return (
    <Screen titleKey="alerts.notification.title">
      {asked.ok && asked.data.length > 0 && (
        <section className="mb-6 space-y-3">
          {asked.data.map((alert) => <AlertCard key={alert.id} alert={alert} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} />)}
        </section>
      )}
      {items.length === 0 ? <EmptyState titleKey="alerts.notification.empty" /> : (
        <>
          {items.some((n) => !n.read) && <div className="mb-3"><ActionButton labelKey="alerts.notification.markAllRead" action={markAllReadAction} /></div>}
          <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white">
            {items.map((n) => {
              const body = (
                <>
                  <span className={`block text-base ${n.read ? 'text-gray-700' : 'font-semibold'}`}>{t(`alerts.notification.kind.${n.kind}`)}</span>
                  {detail(n) && <span className="block text-base">{detail(n)}</span>}
                  <span className="block text-base text-gray-600">{at(n.createdAt)}</span>
                </>
              );
              return (
                <li key={n.id} data-unread={n.read ? undefined : 'true'}>
                  {n.href ? <Link href={n.href} className="block min-h-12 px-4 py-3">{body}</Link> : <div className="px-4 py-3">{body}</div>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {page.ok && page.data.nextCursor && (
        <Link href={`/notifications?${new URLSearchParams({ cursor: page.data.nextCursor })}`} className={`${SECONDARY_BUTTON} mt-4 w-full`}>
          {t('alerts.filter.more')}
        </Link>
      )}
    </Screen>
  );
}
