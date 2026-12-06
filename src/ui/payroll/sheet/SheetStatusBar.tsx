'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id } from '@/domain/platform/types';
import type { SheetStatus } from '@/domain/payroll/sheet/types';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { setSheetStatusAction } from '../sheetActions';

type Props = { locationId: Id | null; month: string; status: SheetStatus; revision: number; canCheck: boolean; canApprove: boolean; canClose?: boolean };

/** Статусы ведомости точки: «Проверено» (гл. бухгалтер), «Утверждено» (учредитель), возврат в черновик — с причиной. */
export function SheetStatusBar({ locationId, month, status, revision, canCheck, canApprove, canClose = false }: Props) {
  const t = useTranslations('payroll.sheet');
  const router = useRouter();
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [backOpen, setBackOpen] = useState(false);
  const [reason, setReason] = useState('');
  const move = (to: SheetStatus, why?: string) => setSheetStatusAction({ locationId, month, to, expectedRevision: revision, reason: why });
  const refresh = () => { setConfirmApprove(false); setBackOpen(false); setReason(''); router.refresh(); };
  const check = useSubmit(() => move('checked'), { onDone: refresh });
  const approve = useSubmit(() => move('approved'), { onDone: refresh });
  const close = useSubmit(() => move('closed'), { onDone: refresh });
  const back = useSubmit(() => move('draft', reason), { onDone: refresh });
  const showCheck = status === 'draft' && canCheck;
  const showApprove = status === 'checked' && canApprove;
  const showBack = (status === 'checked' || status === 'approved') && (canCheck || canApprove);
  const showClose = status === 'paid' && canClose;
  if (!showCheck && !showApprove && !showBack && !showClose) return null;
  return (
    <div className="space-y-2" data-testid="sheet-status-bar">
      <FormStatus state={check.state} onRetry={check.retry} />
      <FormStatus state={approve.state} onRetry={approve.retry} />
      <FormStatus state={close.state} onRetry={close.retry} />
      <FormStatus state={back.state} onRetry={back.retry} />
      <div className="flex flex-wrap gap-2">
        {showCheck && <button type="button" className={`${PRIMARY_BUTTON} sm:w-auto`} disabled={check.state.kind === 'sending'} onClick={() => void check.submit()}>{t('action.check')}</button>}
        {showApprove && <button type="button" className={`${PRIMARY_BUTTON} sm:w-auto`} onClick={() => setConfirmApprove(true)}>{t('action.approve')}</button>}
        {showClose && <button type="button" className={`${PRIMARY_BUTTON} sm:w-auto`} data-testid="sheet-close" disabled={close.state.kind === 'sending'} onClick={() => void close.submit()}>{t('action.close')}</button>}
        {showBack && <button type="button" className={SECONDARY_BUTTON} onClick={() => setBackOpen((v) => !v)}>{t('action.back')}</button>}
      </div>
      {backOpen && (
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); void back.submit(); }}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={INPUT} aria-label={t('action.reason')} placeholder={t('action.reasonHint')} maxLength={500} required />
          <button type="submit" className={SECONDARY_BUTTON} disabled={!reason.trim() || back.state.kind === 'sending'}>{t('action.confirmBack')}</button>
        </form>
      )}
      <ConfirmSheet open={confirmApprove} onClose={() => setConfirmApprove(false)} onConfirm={() => void approve.submit()} title={t('action.approveTitle')}
        consequence={t('action.approveConsequence')} confirmLabel={t('action.approve')} busy={approve.state.kind === 'sending'} />
    </div>
  );
}
