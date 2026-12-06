import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import type { DomainError, Locale } from '@/domain/platform/types';
import { formatDateTime } from '@/i18n/format';
import { Screen } from '@/ui/kit/Screen';
import { SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';

/** Отказ домена на экране приёмки: «Уже принято: <кто>, <когда>», «Нет доступа», «Документ отменён» — и ссылка на главную. */
export async function ReceiveError({ error, timeZone }: { error: DomainError; timeZone: string }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale() as Promise<Locale>]);
  const meta = (error.meta ?? {}) as Record<string, unknown>;
  const at = typeof meta.at === 'string' ? formatDateTime(meta.at, { locale, timeZone }) : '';
  const by = typeof meta.by === 'string' ? meta.by : '';
  return (
    <Screen titleKey="receiving.ui.home.awaiting" backHref="/l">
      <div className="space-y-4">
        <p role="alert" className={`rounded-card border p-4 text-h2 ${TONE_CLASSES.bad}`}>{t(error.messageKey, { by, at })}</p>
        <Link href="/l" className={SECONDARY_BUTTON}>{t('receiving.ui.error.home')}</Link>
      </div>
    </Screen>
  );
}
