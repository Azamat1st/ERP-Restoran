'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ShortageDecision as Decision } from '@/domain/cash';
import type { Id } from '@/domain/platform/types';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FormStatus } from '@/ui/kit/FormStatus';
import { type SubmitState, useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { decideShortageAction } from './actions';

type Props = { shiftId: Id; amountLabel: string; employees: { id: Id; fullName: string }[];
  /** Разрешение учредителя на правку закрытого отчёта: с ним «Списать» проходит и после закрытия недели. */
  closedEditId?: Id | null };

/** Недостача выше порога ждёт решения: «Списать» — расход «Недостача кассы», «Удержать» — долг сотрудника со ссылкой на смену. */
export function ShortageDecision({ shiftId, amountLabel, employees, closedEditId }: Props) {
  const t = useTranslations('cash.card');
  const router = useRouter();
  const [pending, setPending] = useState<Decision | null>(null);
  const [employeeId, setEmployeeId] = useState('');
  const [comment, setComment] = useState('');
  const decide = useSubmit<{ status: Decision }>(() => decideShortageAction({ shiftId, decision: pending ?? 'write_off',
    employeeId: pending === 'deduct' && employeeId ? employeeId : null, comment: comment.trim() || null, closedEditId }), { onDone: () => { setPending(null); router.refresh(); } });
  const state: SubmitState<unknown> = decide.state;
  return (
    <div className="space-y-3 rounded-control border border-line p-3" data-testid="shortage-decision">
      <p className="text-body font-semibold">{t('shortagePending', { amount: amountLabel })}</p>
      <FormStatus state={state} onRetry={decide.retry} />
      <label className="block text-small font-semibold text-ink">
        {t('deductEmployee')}
        <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={`${INPUT} mt-1`}>
          <option value="">{t('deductDefault')}</option>
          {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
        </select>
      </label>
      <label className="block text-small font-semibold text-ink">
        {t('decisionComment')}
        <input value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className={PRIMARY_BUTTON} onClick={() => setPending('write_off')}>{t('writeOff')}</button>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => setPending('deduct')}>{t('deduct')}</button>
      </div>
      <ConfirmSheet open={pending !== null} onClose={() => setPending(null)} busy={decide.state.kind === 'sending'} onConfirm={() => void decide.submit()}
        title={pending === 'deduct' ? t('deductTitle') : t('writeOffTitle')} consequence={pending === 'deduct' ? t('deductConsequence') : t('writeOffConsequence')}
        confirmLabel={pending === 'deduct' ? t('deduct') : t('writeOff')} />
    </div>
  );
}
