'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useMemo } from 'react';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';

/** Фото, вернувшееся из черновика: PhotoCapture своё превью не принимает, поэтому показываем его рядом. */
export function RestoredPhoto({ blob, onRemove }: { blob: Blob; onRemove: () => void }) {
  const t = useTranslations('offline');
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div className="space-y-2" data-testid="restored-photo">
      {/* eslint-disable-next-line @next/next/no-img-element -- локальный Blob, оптимизатору Next нечего делать */}
      {<img src={url} alt={t('restoredPhoto')} className="h-32 w-auto rounded-control border border-line" />}
      <button type="button" className={SECONDARY_BUTTON} onClick={onRemove}>{t('removePhoto')}</button>
    </div>
  );
}
