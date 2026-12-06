'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ClosedEditInfo } from '@/domain/cash';
import type { Id } from '@/domain/platform/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { checkReportAction, decideEditAction, requestEditAction, requestFixAction } from './actions';

type Props = {
  reportId: Id;
  status: 'draft' | 'submitted' | 'checked' | 'closed';
  /** «Проверен» и «Попросить правку»: гл. бухгалтер и учредитель. */
  canCheck: boolean;
  /** «Попросить правку» у закрытого: управляющий точки и гл. бухгалтер. */
  canAskEdit: boolean;
  /** «Разрешить / Отказать»: учредитель. */
  canDecide: boolean;
  closedEdit: ClosedEditInfo | null;
};

/** Кнопки контроля отчёта дня: «Проверен», «Попросить правку» (с причиной), просьба по закрытому и решение учредителя. */
export function ReportControl({ reportId, status, canCheck, canAskEdit, canDecide, closedEdit }: Props) {
  const t = useTranslations('cashctl.card');
  const router = useRouter();
  const [ask, setAsk] = useState(false);
  const [text, setText] = useState('');
  const done = { onDone: () => { setAsk(false); setText(''); router.refresh(); } };
  const check = useSubmit<unknown>(() => checkReportAction({ reportId }), done);
  const fix = useSubmit<unknown>(() => requestFixAction({ reportId, comment: text.trim() }), done);
  const edit = useSubmit<unknown>((idempotencyKey) => requestEditAction({ idempotencyKey, reportId, reason: text.trim() }), done);
  const approve = useSubmit<unknown>(() => decideEditAction({ requestId: closedEdit?.requestId ?? '', decision: 'approved' }), done);
  const reject = useSubmit<unknown>(() => decideEditAction({ requestId: closedEdit?.requestId ?? '', decision: 'rejected' }), done);
  const closed = status === 'closed';
  const pendingRequest = closed && closedEdit?.state === 'pending';
  const showAsk = (closed ? canAskEdit && !pendingRequest : canCheck && (status === 'submitted' || status === 'checked'));
  const sender = closed ? edit : fix;
  return (
    <div className="space-y-3" data-testid="report-control">
      {canCheck && status === 'submitted' && (
        <div className="space-y-2">
          <FormStatus state={check.state} onRetry={check.retry} />
          <button type="button" className={PRIMARY_BUTTON} data-testid="check-report" disabled={check.state.kind === 'sending'} onClick={() => void check.submit()}>{t('check')}</button>
        </div>
      )}
      {closedEdit && closed && <p className="text-body" data-testid="closed-edit-state">{t(`closedEdit.${closedEdit.state}`, { by: closedEdit.by, reason: closedEdit.reason ?? '—' })}</p>}
      {pendingRequest && canDecide && (
        <div className="space-y-2" data-testid="closed-edit-decide">
          <FormStatus state={approve.state.kind === 'idle' ? reject.state : approve.state} onRetry={approve.retry} />
          <div className="grid grid-cols-2 gap-3">
            <button type="button" className={PRIMARY_BUTTON} data-testid="edit-approve" onClick={() => void approve.submit()}>{t('allow')}</button>
            <button type="button" className={SECONDARY_BUTTON} data-testid="edit-reject" onClick={() => void reject.submit()}>{t('deny')}</button>
          </div>
        </div>
      )}
      {showAsk && !ask && <button type="button" className={SECONDARY_BUTTON} data-testid="ask-fix" onClick={() => setAsk(true)}>{t('askFix')}</button>}
      {showAsk && ask && (
        <form className="space-y-2 rounded-control border border-line p-3" data-testid="ask-fix-form" onSubmit={(e) => { e.preventDefault(); void sender.submit(); }}>
          <label className="block text-small font-semibold text-ink">{closed ? t('askEditReason') : t('askFixComment')}
            <input name="reason" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} className={`${INPUT} mt-1`} />
          </label>
          <FormStatus state={sender.state} onRetry={sender.retry} />
          <div className="grid grid-cols-2 gap-3">
            <button type="submit" className={PRIMARY_BUTTON} disabled={text.trim().length < 3 || sender.state.kind === 'sending'}>{t('send')}</button>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setAsk(false)}>{t('cancel')}</button>
          </div>
        </form>
      )}
    </div>
  );
}
