'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ShipResult } from '@/domain/movement/types';
import { PRIMARY_BUTTON, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';

/** Третий экран сборки и отгрузки: «Отгружено», накладная «в пути», задачи на недостачу. */
export function Shipped({ result }: { result: ShipResult }) {
  const t = useTranslations('movement');
  return (
    <div className="space-y-4">
      <div role="status" className={`space-y-2 rounded-card border p-4 ${TONE_CLASSES.ok}`}>
        <h2 className="text-h1 font-semibold">{t('carrier.done')}</h2>
        <p className="text-h2">{t('carrier.doneNumber', { number: result.number })}</p>
        {result.tasksCreated > 0 && <p className="text-body">{t('carrier.tasks', { count: result.tasksCreated })}</p>}
      </div>
      <Link href={`/doc/${result.documentId}`} className={`${SECONDARY_BUTTON} w-full`}>{t('carrier.openDoc')}</Link>
      <Link href="/l" className={PRIMARY_BUTTON}>{t('request.toHome')}</Link>
    </div>
  );
}
