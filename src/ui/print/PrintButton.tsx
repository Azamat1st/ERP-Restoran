'use client';

import { useTranslations } from 'next-intl';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';

/** «Печать» и «Назад» — на листе скрыты при печати. */
export function PrintButton({ backHref }: { backHref?: string }) {
  const t = useTranslations('print');
  return (
    <div className="mb-4 flex gap-3 print:hidden">
      {backHref && <a href={backHref} className={SECONDARY_BUTTON}>{t('back')}</a>}
      <button type="button" className={SECONDARY_BUTTON} onClick={() => window.print()} data-testid="print-button">{t('button')}</button>
    </div>
  );
}
