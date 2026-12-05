'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { EmployeeRequestKind, EmployeeRequestStatus, RequestDecision } from '@/domain/payroll/types';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { Tag } from '@/ui/kit/Tag';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { decideRequestAction, resubmitRequestAction } from './actions';

export type RequestItem = {
  id: Id; kind: EmployeeRequestKind; status: EmployeeRequestStatus; employeeId: Id; employeeName: string; comment: string | null; roleVacant: boolean;
  /** Какие кнопки показать этой роли: решает сервер по `can()`; домен всё равно проверит. */
  decisions: RequestDecision[]; canResubmit: boolean;
};

function RequestCard({ item }: { item: RequestItem }) {
  const t = useTranslations('payroll.screen.requests');
  const router = useRouter();
  const [comment, setComment] = useState('');
  const decision = useRef<RequestDecision | 'resubmit'>('check');
  const { state, submit, retry, fieldError } = useSubmit(() => decision.current === 'resubmit'
    ? resubmitRequestAction({ requestId: item.id })
    : decideRequestAction({ requestId: item.id, decision: decision.current, comment: comment || undefined }), { onDone: () => router.refresh() });
  const needsComment = item.decisions.includes('return') || item.decisions.includes('reject');
  const press = (d: RequestDecision | 'resubmit') => { decision.current = d; void submit(); };
  return (
    <li className="space-y-3 rounded-card bg-white p-4" data-testid="employee-request">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <a href={`/employee/${item.employeeId}`} className="text-body font-semibold">{item.employeeName}</a>
          <p className="text-small text-ink-muted">{t(`kind.${item.kind}`)}</p>
        </div>
        <Tag tone={item.status === 'returned' || item.status === 'rejected' ? 'bad' : item.status === 'submitted' ? 'warn' : 'ok'}>{t(`status.${item.status}`)}</Tag>
      </div>
      {item.roleVacant && <p className="text-small text-ink-muted">{t('roleVacant')}</p>}
      {item.comment && <p className="text-small text-ink-muted">{item.comment}</p>}
      <FormStatus state={state} onRetry={retry} />
      {needsComment && (
        <label className="block space-y-1">
          <span className="text-small text-ink-muted">{t('comment')}</span>
          <input value={comment} className={INPUT} onChange={(e) => setComment(e.target.value)} aria-label={t('comment')} />
          <FieldError messageKey={fieldError('comment')} />
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {item.decisions.map((d) => (
          <button key={d} type="button" disabled={state.kind === 'sending'} onClick={() => press(d)} className={d === 'check' || d === 'approve' ? `${PRIMARY_BUTTON} sm:w-auto` : SECONDARY_BUTTON}>
            {t(`action.${d}`)}
          </button>
        ))}
        {item.canResubmit && <button type="button" disabled={state.kind === 'sending'} onClick={() => press('resubmit')} className={SECONDARY_BUTTON}>{t('resubmit')}</button>}
      </div>
    </li>
  );
}

/** Заявки сотрудников: «проверить», «утвердить», «вернуть», «отклонить» (M-69). */
export function RequestList({ items }: { items: RequestItem[] }) {
  const t = useTranslations('payroll.screen.requests');
  if (items.length === 0) return <p className="text-body text-ink-muted">{t('empty')}</p>;
  return <ul className="space-y-3">{items.map((i) => <RequestCard key={i.id} item={i} />)}</ul>;
}
