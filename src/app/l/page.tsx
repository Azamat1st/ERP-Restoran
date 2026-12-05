import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { getLocationHome } from '@/domain/movement';
import type { Locale } from '@/domain/platform/types';
import type { AwaitingItem } from '@/domain/receiving';
import { formatDateTime } from '@/i18n/format';
import { AlertCard } from '@/ui/alerts/AlertCard';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { StatusBadge } from '@/ui/kit/StatusBadge';
import { SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { DueTimer } from '@/ui/receiving/DueTimer';
import { POINT_OPERATIONS } from './operations';

const receiveHref = (item: AwaitingItem) =>
  item.stage === 'invoice' && item.receiptId ? `/l/receive/${item.documentId}?receipt=${item.receiptId}` : `/l/receive/${item.documentId}`;
const OPEN_REQUEST = ['submitted', 'in_progress'];

/** Главная точки (§13): «Спросили» первой, «Ждут приёмки» с таймером, «Заявки на сборку», «Мои заявки», кнопки операций по типу точки. */
export default async function PointHomePage() {
  const ctx = await currentCtx();
  if (!ctx?.actingLocationId) return null;
  const [home, settings, locale, t, tm, tc] = await Promise.all([getLocationHome(ctx), getSettings(), getLocale() as Promise<Locale>,
    getTranslations('receiving.ui.home'), getTranslations('movement.home'), getTranslations()]);
  if (!home.ok) throw new Error(`point home: ${home.error.code}`);
  const { awaiting, toPick, myRequests, explanationsRequested: asked, location } = home.data;
  const openRequests = myRequests.filter((r) => OPEN_REQUEST.includes(r.status));
  const noTasks = asked.length === 0 && awaiting.length === 0 && toPick.length === 0 && openRequests.length === 0;
  const at = (iso: string) => formatDateTime(iso, { locale, timeZone: settings.timezone });
  const now = ctx.now.toISOString();
  return (
    <Screen titleKey="receiving.ui.home.title">
      <div className="space-y-6">
        {noTasks && <p className={`rounded-xl border p-4 text-lg font-medium ${TONE_CLASSES.neutral}`}>{tm('noTasks')}</p>}
        {asked.length > 0 && (
          <section aria-labelledby="asked" className="space-y-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-3">
            <h2 id="asked" className="text-lg font-semibold">{t('asked', { count: asked.length })}</h2>
            {asked.map((alert) => <AlertCard key={alert.id} alert={alert} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} />)}
          </section>
        )}
        <section aria-labelledby="awaiting" className="space-y-3">
          <h2 id="awaiting" className="text-lg font-semibold">{t('awaiting')}</h2>
          {awaiting.length === 0 && <p className="text-base text-gray-600">{t('empty')}</p>}
          <ul className="space-y-3">
            {awaiting.map((item) => (
              <li key={item.documentId}>
                <Link href={receiveHref(item)} className="block space-y-2 rounded-xl border border-gray-200 bg-white p-4">
                  <span className="block text-lg font-semibold">{t('docTitle', { kind: tc(`common.docKind.${item.kind}`), number: item.number })}</span>
                  {item.from && <span className="block text-base">{item.from.name}</span>}
                  <span className="block text-base text-gray-600">{t('sentAt', { at: at(item.sentAt) })} · {t('lines', { count: item.lineCount })}</span>
                  <span className="flex flex-wrap items-center gap-2">
                    <DueTimer dueAt={item.dueAt} now={now} />
                    <span className="text-base font-medium">{t(`stage.${item.stage}`)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        {(toPick.length > 0 || location.canBeSource) && (
          <section aria-labelledby="to-pick" className="space-y-3">
            <h2 id="to-pick" className="text-lg font-semibold">{tm('toPick')}</h2>
            {toPick.length === 0 && <p className="text-base text-gray-600">{tm('noTasks')}</p>}
            <ul className="space-y-3">
              {toPick.map((r) => (
                <li key={r.requestId}>
                  <Link href={`/l/pick/${r.requestId}`} className="block space-y-1 rounded-xl border border-gray-200 bg-white p-4">
                    <span className="block text-lg font-semibold">{tm('requestTitle', { number: r.number })}</span>
                    <span className="block text-base">{r.fromName}</span>
                    <span className="flex flex-wrap items-center gap-2 text-base text-gray-600">
                      {r.urgent && <span className={`rounded-lg border px-2 font-semibold ${TONE_CLASSES.bad}`}>{tm('urgent')}</span>}
                      {at(r.createdAt)} · {tm('lineCount', { count: r.lineCount })}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {myRequests.length > 0 && (
          <section aria-labelledby="my-requests" className="space-y-3">
            <h2 id="my-requests" className="text-lg font-semibold">{tm('myRequests')}</h2>
            <ul className="space-y-3">
              {myRequests.slice(0, 5).map((r) => (
                <li key={r.requestId}>
                  <Link href={`/l/requests?id=${r.requestId}`} className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white p-4">
                    <span className="text-lg font-semibold">{tm('requestTitle', { number: r.number })}</span>
                    <StatusBadge status={r.status} kind="request" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        <nav aria-label={tm('operations')} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {POINT_OPERATIONS[location.type].map((op) => <Link key={op.href + op.labelKey} href={op.href} className={SECONDARY_BUTTON}>{tc(op.labelKey)}</Link>)}
        </nav>
      </div>
    </Screen>
  );
}
