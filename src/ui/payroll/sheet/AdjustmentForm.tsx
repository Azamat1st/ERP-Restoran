'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { ADJUSTMENT_KINDS, MANAGER_ADJUSTMENT_KINDS, type AdjustmentKind } from '@/domain/payroll/sheet/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { addAdjustmentAction } from '../sheetActions';

type Props = { employees: readonly { id: Id; name: string }[]; month: string; currencySymbol: string; isManager: boolean };
type Notice = 'active' | 'pending' | null;

function Inner({ employees, month, currencySymbol, isManager, onDone }: Props & { onDone: (status: 'active' | 'pending') => void }) {
  const t = useTranslations('payroll.sheet');
  const kinds: readonly AdjustmentKind[] = (isManager ? MANAGER_ADJUSTMENT_KINDS : ADJUSTMENT_KINDS).filter((k) => k !== 'correction');
  const [employeeId, setEmployeeId] = useState<string>('');
  const [kind, setKind] = useState<AdjustmentKind>(kinds[0]);
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const send = useSubmit((idempotencyKey) => addAdjustmentAction({ idempotencyKey, employeeId, month, kind, amount: amount ?? 0, reason }), { onDone: (d) => onDone(d.status === 'pending' ? 'pending' : 'active') });
  return (
    <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <FormStatus state={send.state} onRetry={send.retry} />
      <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={INPUT} aria-label={t('adjust.employee')}>
        <option value="">{t('adjust.choose')}</option>
        {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
      </select>
      <select value={kind} onChange={(e) => setKind(e.target.value as AdjustmentKind)} className={INPUT} aria-label={t('adjust.kind')}>
        {kinds.map((k) => <option key={k} value={k}>{t(`adjKind.${k}`)}</option>)}
      </select>
      <MoneyInput value={amount} onChange={setAmount} currencySymbol={currencySymbol} label={t('adjust.amount')} errorKey={send.fieldError('amount')} />
      <input value={reason} onChange={(e) => setReason(e.target.value)} className={INPUT} aria-label={t('adjust.reason')} placeholder={t('adjust.reason')} maxLength={500} />
      <button type="submit" className={PRIMARY_BUTTON} disabled={!employeeId || !amount || !reason.trim() || send.state.kind === 'sending'}>{t('adjust.add')}</button>
    </form>
  );
}

/** Премия, доплата, штраф, удержание с основанием (M-75). Выше порога корректировка уходит на проверку, ниже — действует сразу. */
export function AdjustmentForm(props: Props) {
  const t = useTranslations('payroll.sheet');
  const router = useRouter();
  const [round, setRound] = useState(0);
  const [notice, setNotice] = useState<Notice>(null);
  return (
    <section className="space-y-3 rounded-card bg-white p-4" data-testid="adjust-form">
      <h2 className="text-h2 font-semibold">{t('adjust.title')}</h2>
      <p className="text-small text-ink-muted">{t('adjust.hint')}</p>
      {notice && <p role="status" className="text-body font-semibold" data-testid="adjust-notice">{t(`adjust.${notice}`)}</p>}
      <Inner key={round} {...props} onDone={(s) => { setNotice(s); setRound((n) => n + 1); router.refresh(); }} />
    </section>
  );
}
