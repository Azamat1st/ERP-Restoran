'use client';

import { useTranslations } from 'next-intl';
import type { Id } from '@/domain/platform/types';
import { useOutboxView, waitingCount } from '@/offline/useOutbox';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import type { Kind } from './model';

/** «Сохранено в телефоне, ждёт отправки (N)»; когда очередь отправит — номер закупки (§15). */
export function Queued({ kind, userId, idempotencyKey }: { kind: Kind; userId: Id; idempotencyKey: string }) {
  const t = useTranslations('offline');
  const tp = useTranslations('purchasing.ui');
  const { items, sent } = useOutboxView(userId);
  const done = sent.find((s) => s.idempotencyKey === idempotencyKey);
  return (
    <div className="space-y-4">
      {done ? <p role="status" className="text-2xl font-bold">{t('sentNow', { number: done.number })}</p> : (
        <>
          <p role="status" className="text-2xl font-bold">{t('queued', { count: Math.max(1, waitingCount(items)) })}</p>
          <p className="text-base">{t('queuedHint')}</p>
        </>
      )}
      <div className="grid gap-2">
        <a href="/p" className={SECONDARY_BUTTON}>{tp('saved.home')}</a>
        <a href={`/p/purchase?kind=${kind}`} className={SECONDARY_BUTTON}>{tp(kind === 'self' ? 'saved.another' : 'saved.anotherOrder')}</a>
      </div>
    </div>
  );
}
