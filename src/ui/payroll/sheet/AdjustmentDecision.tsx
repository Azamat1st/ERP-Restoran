'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { decideAdjustmentAction } from '../sheetActions';

/** Шаг по корректировке выше порога (M-75): «Проверено» (гл. бухгалтер) или «Утверждено» (учредитель), «Отклонить» — на любом шаге. Кнопки видит тот, у кого шаг по `can()`. */
export function AdjustmentDecision({ adjustmentId, step }: { adjustmentId: Id; step: 'check' | 'approve' }) {
  const t = useTranslations('payroll.sheet.decide');
  const router = useRouter();
  const [comment, setComment] = useState('');
  const send = (decision: 'approved' | 'rejected') => decideAdjustmentAction({ adjustmentId, step, decision, comment: comment.trim() || undefined });
  const approve = useSubmit(() => send('approved'), { onDone: () => router.refresh() });
  const reject = useSubmit(() => send('rejected'), { onDone: () => router.refresh() });
  const busy = approve.state.kind === 'sending' || reject.state.kind === 'sending';
  return (
    <div className="space-y-2">
      <FormStatus state={approve.state} onRetry={approve.retry} />
      <FormStatus state={reject.state} onRetry={reject.retry} />
      <input value={comment} onChange={(e) => setComment(e.target.value)} className={INPUT} aria-label={t('comment')} placeholder={t('comment')} maxLength={500} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${PRIMARY_BUTTON} sm:w-auto`} disabled={busy} onClick={() => void approve.submit()}>{t(step)}</button>
        <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => void reject.submit()}>{t('reject')}</button>
      </div>
    </div>
  );
}
