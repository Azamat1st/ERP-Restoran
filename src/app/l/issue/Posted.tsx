'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { PostedResult } from '@/domain/movement/types';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';

/** Итог операции точки: «Выдано» / «Записано», номер документа ссылкой, «На главную». */
export function Posted({ title, result }: { title: string; result: PostedResult }) {
  const t = useTranslations('movement.issue');
  return (
    <div role="status" className="space-y-4 rounded-xl border border-green-300 bg-green-50 p-4">
      <p className="text-2xl font-semibold">{title}</p>
      <Link href={`/doc/${result.documentId}`} className="block text-lg underline">{t('doneNumber', { number: result.number })}</Link>
      <Link href="/l" className={`${PRIMARY_BUTTON} block text-center`}>{t('home')}</Link>
    </div>
  );
}
