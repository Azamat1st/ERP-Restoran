'use client';

import { useTranslations } from 'next-intl';
import { TONE_CLASSES } from '@/ui/kit/tone';
import { useViewer } from '@/ui/kit/viewer';
import { stopActingAction } from './actions';

/** «Вы работаете за: <точка> (админ)» и «Выйти» — на всех экранах, пока админ работает за точку или закупщика (§4). */
export function ActingBanner() {
  const t = useTranslations('identity.actAs');
  const viewer = useViewer();
  if (viewer?.role !== 'admin' || !viewer.actingLocation) return null;
  return (
    <div role="status" className={`flex items-center justify-between gap-3 border-b px-4 py-2 ${TONE_CLASSES.warn}`}>
      <span className="text-body font-medium">{t('banner', { name: viewer.actingLocation.name })}</span>
      <form action={stopActingAction}>
        <button type="submit" className="min-h-12 rounded-control border border-peach-text bg-white px-4 text-body font-medium">{t('exit')}</button>
      </form>
    </div>
  );
}
