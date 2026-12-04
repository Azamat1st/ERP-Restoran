'use client';

import { useTranslations } from 'next-intl';
import { useOnline } from './online';
import { TONE_CLASSES } from './tone';

/** Плашка сети: «Нет связи»; «Ждут отправки: N»; «Данные от …». */
export function NetworkBanner({ pendingCount = 0, dataFrom = null }: { pendingCount?: number; dataFrom?: string | null }) {
  const t = useTranslations('common.network');
  const online = useOnline();
  if (online && pendingCount === 0 && !dataFrom) return null;
  return (
    <div role="status" className={`space-y-1 border-b px-4 py-2 text-base ${TONE_CLASSES[online ? 'warn' : 'bad']}`}>
      {!online && <p className="font-semibold">{t('offline')}</p>}
      {pendingCount > 0 && <p>{t('pending', { count: pendingCount })}</p>}
      {dataFrom && <p>{t('dataFrom', { date: dataFrom })}</p>}
    </div>
  );
}
