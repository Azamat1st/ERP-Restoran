'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { cancelPlannedAction, settlePlannedAction } from './founderActions';

export type SettleOption = { value: string; label: string; amountText: string; differs: boolean };

/** Кнопки открытой плановой записи: «Погасить строкой выписки» (выбор из подходящих строк) и «Отменить» с причиной. */
export function PlannedButtons({ id, title, plannedText, candidates }: { id: string; title: string; plannedText: string; candidates: SettleOption[] }) {
  const t = useTranslations('founders.ui');
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [lineId, setLineId] = useState(candidates[0]?.value ?? '');
  const chosen = candidates.find((o) => o.value === lineId);
  const differs = chosen?.differs ?? false;
  const pending = useRef<() => Promise<unknown>>(async () => ({ ok: false, error: { code: 'VALIDATION' } }));
  const send = useSubmit<unknown>(async () => pending.current() as never, { onDone: () => router.refresh() });
  const go = (fn: () => Promise<unknown>) => { pending.current = fn; void send.submit(); };
  return (
    <div className="mt-2 flex flex-col gap-2" data-testid={`planned-actions-${title}`}>
      {candidates.length > 0 && (
        <div className="flex flex-col gap-2">
          <select className={INPUT} aria-label={t('f.bankLine')} value={lineId} onChange={(e) => setLineId(e.target.value)}>{candidates.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          {differs && <p className="text-small text-red" role="alert" data-testid="settle-diff">{t('settleDiff', { line: chosen?.amountText ?? '', planned: plannedText })}</p>}
          <button type="button" className={PRIMARY_BUTTON} onClick={() => go(() => settlePlannedAction({ id, bankLineId: lineId, ...(differs ? { confirmDifference: true } : {}) }))}>{t(differs ? 'settleWithDiff' : 'settle')}</button>
        </div>
      )}
      <input className={INPUT} aria-label={t('f.cancelReason')} placeholder={t('f.cancelReason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      <button type="button" className={SECONDARY_BUTTON} onClick={() => go(() => cancelPlannedAction({ id, reason }))}>{t('cancelPlanned')}</button>
      <FormStatus state={send.state} onRetry={send.retry} />
    </div>
  );
}
