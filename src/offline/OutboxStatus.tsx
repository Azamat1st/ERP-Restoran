'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { type OutboxError, warnOffline } from './idb';
import { outbox, type OutboxEntry, SERVER_FAILED_KEY, type SentEntry } from './outbox';
import { waitingCount } from './useOutbox';

const errorKeys = (e: OutboxError | null) => (!e ? [] : e.fields && Object.keys(e.fields).length > 0 ? [...new Set(Object.values(e.fields))] : [e.messageKey]);

/** «Войдите снова, чтобы отправить N закупок», «Отправлено: № N» и (на главной) «Не отправлено» с «Открыть и исправить» (§15). */
export function OutboxStatus({ items, sent, showFailed, timeZone }: { items: OutboxEntry[]; sent: SentEntry[]; showFailed: boolean; timeZone: string }) {
  const t = useTranslations('offline');
  const tr = useTranslations();
  const locale = useLocale() as Locale;
  const failed = items.filter((i) => i.state === 'failed');
  const needsLogin = items.some((i) => i.state === 'login');
  return (
    <div className="space-y-3 empty:hidden">
      {needsLogin && (
        <div role="alert" className={`space-y-2 rounded-xl border p-3 ${TONE_CLASSES.warn}`}>
          <p className="text-base font-semibold">{t('login', { count: waitingCount(items) })}</p>
          <a href="/login?next=%2Fp" className={SECONDARY_BUTTON}>{t('loginAction')}</a>
        </div>
      )}
      {sent.map((s) => <p key={s.idempotencyKey} role="status" className={`rounded-xl border p-3 text-base ${TONE_CLASSES.ok}`}>{t('sentNow', { number: s.number })}</p>)}
      {showFailed && failed.length > 0 && (
        <section aria-labelledby="outbox-failed" className={`space-y-2 rounded-xl border p-3 ${TONE_CLASSES.bad}`}>
          <h2 id="outbox-failed" className="text-lg font-semibold">{t('failedTitle', { count: failed.length })}</h2>
          <ul className="space-y-3">
            {failed.map((f) => (
              <li key={f.idempotencyKey} data-testid="outbox-failed" className="space-y-1">
                <p className="text-base font-medium">{t('failedItem', { date: formatDateTime(f.savedAt, { locale, timeZone }) })}</p>
                {errorKeys(f.error).map((k) => <p key={k} className="text-base">{tr(k, { code: String(f.error?.meta?.status ?? '') })}</p>)}
                {f.error?.messageKey === SERVER_FAILED_KEY && (
                  <button type="button" className={SECONDARY_BUTTON}
                    onClick={() => { outbox.retry(f.idempotencyKey).catch((error: unknown) => warnOffline('outbox retry', error)); }}>{t('retry')}</button>
                )}
                <a href={`/p/purchase?kind=${f.kind}&outbox=${encodeURIComponent(f.idempotencyKey)}`} className={SECONDARY_BUTTON}>{t('fix')}</a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
