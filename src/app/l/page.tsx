import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { listMyExplanationRequests } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { type AwaitingItem, listAwaitingReceipt } from '@/domain/receiving';
import { formatDateTime } from '@/i18n/format';
import { AlertCard } from '@/ui/alerts/AlertCard';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { DueTimer } from '@/ui/receiving/DueTimer';

const receiveHref = (item: AwaitingItem) =>
  item.stage === 'invoice' && item.receiptId ? `/l/receive/${item.documentId}?receipt=${item.receiptId}` : `/l/receive/${item.documentId}`;

/** Главная точки (§13): «Спросили» (карточка «Объяснение»), «Ждут приёмки» с таймером; остальные блоки ставит таск 09. */
export default async function PointHomePage() {
  const ctx = await currentCtx();
  if (!ctx?.actingLocationId) return null;
  const [awaiting, asked, settings, locale, t, tc] = await Promise.all([listAwaitingReceipt(ctx), listMyExplanationRequests(ctx), getSettings(),
    getLocale() as Promise<Locale>, getTranslations('receiving.ui.home'), getTranslations('common')]);
  if (!awaiting.ok) throw new Error(`point home: ${awaiting.error.code}`);
  if (!asked.ok) throw new Error(`point home explanations: ${asked.error.code}`);
  const now = ctx.now.toISOString();
  return (
    <Screen titleKey="receiving.ui.home.title">
      <div className="space-y-6">
        {asked.data.length > 0 && (
          <section aria-labelledby="asked" className="space-y-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-3">
            <h2 id="asked" className="text-lg font-semibold">{t('asked', { count: asked.data.length })}</h2>
            {asked.data.map((alert) => <AlertCard key={alert.id} alert={alert} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} />)}
          </section>
        )}
        <section aria-labelledby="awaiting" className="space-y-3">
          <h2 id="awaiting" className="text-lg font-semibold">{t('awaiting')}</h2>
          {awaiting.data.length === 0 && <p className="text-base text-gray-600">{t('empty')}</p>}
          <ul className="space-y-3">
            {awaiting.data.map((item) => (
              <li key={item.documentId}>
                <Link href={receiveHref(item)} className="block space-y-2 rounded-xl border border-gray-200 bg-white p-4">
                  <span className="block text-lg font-semibold">{t('docTitle', { kind: tc(`docKind.${item.kind}`), number: item.number })}</span>
                  {item.from && <span className="block text-base">{item.from.name}</span>}
                  <span className="block text-base text-gray-600">
                    {t('sentAt', { at: formatDateTime(item.sentAt, { locale, timeZone: settings.timezone }) })} · {t('lines', { count: item.lineCount })}
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <DueTimer dueAt={item.dueAt} now={now} />
                    <span className="text-base font-medium">{t(`stage.${item.stage}`)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <Link href="/l/receive/unplanned" className={SECONDARY_BUTTON}>{t('unplanned')}</Link>
      </div>
    </Screen>
  );
}
