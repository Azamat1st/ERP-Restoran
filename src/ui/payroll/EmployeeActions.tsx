'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { PERCENT_BASES, RATE_KINDS, type PercentBase, type RateKind } from '@/domain/payroll/types';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { cancelTransferAction, changeEmployeeAction, linkAccountAction, transferEmployeeAction } from './actions';

const NONE = '';

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-card bg-white p-4">
      <h2 className="text-h2">{title}</h2>
      {children}
    </section>
  );
}

/** Новая ставка «действует с»: учредитель применяет сразу, бухгалтерия — заявкой; прошлое не переписывается. */
export function RateForm({ employeeId, currencySymbol, today }: { employeeId: Id; currencySymbol: string; today: string }) {
  const t = useTranslations('payroll.screen');
  const router = useRouter();
  const [kind, setKind] = useState<RateKind>('monthly');
  const [amount, setAmount] = useState<number | null>(null);
  const [percent, setPercent] = useState('');
  const [base, setBase] = useState<PercentBase>('location_revenue');
  const [from, setFrom] = useState(today);
  const { state, submit, retry, fieldError } = useSubmit((idempotencyKey) => changeEmployeeAction({ idempotencyKey, employeeId, kind: 'rate',
    rate: kind === 'percent' ? { kind, percent: Number(percent.replace(',', '.')) || undefined, percentBase: base, effectiveFrom: from } : { kind, amount, effectiveFrom: from } }),
  { onDone: () => router.refresh() });
  return (
    <Block title={t('card.newRate')}>
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <FormStatus state={state} onRetry={retry} />
        <select aria-label={t('hire.rateKind')} value={kind} className={INPUT} onChange={(e) => setKind(e.target.value as RateKind)}>
          {RATE_KINDS.map((k) => <option key={k} value={k}>{t(`rateKind.${k}`)}</option>)}
        </select>
        {kind === 'percent' ? (
          <>
            <input aria-label={t('hire.percent')} placeholder={t('hire.percent')} inputMode="decimal" value={percent} className={INPUT} onChange={(e) => setPercent(e.target.value)} />
            <select aria-label={t('hire.percentBase')} value={base} className={INPUT} onChange={(e) => setBase(e.target.value as PercentBase)}>
              {PERCENT_BASES.map((b) => <option key={b} value={b}>{t(`percentBase.${b}`)}</option>)}
            </select>
          </>
        ) : <MoneyInput label={t('hire.amount')} value={amount} currencySymbol={currencySymbol} onChange={setAmount} errorKey={fieldError('rate')} />}
        <label className="block space-y-1">
          <span className="text-small font-semibold">{t('card.rateFrom')}</span>
          <input type="date" value={from} className={INPUT} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <FieldError messageKey={state.kind === 'invalid' ? state.error.messageKey : null} />
        <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'}>{t('card.rateSend')}</button>
        {state.kind === 'done' && <p role="status">{state.data.applied ? t('card.rateApplied') : t('card.rateRequested')}</p>}
      </form>
    </Block>
  );
}

/** Перевод с 1-го числа выбранного месяца: прошлые дни остаются за прежней точкой. */
export function TransferForm({ employeeId, locations, month }: { employeeId: Id; locations: { id: Id; name: string }[]; month: string }) {
  const t = useTranslations('payroll.screen');
  const router = useRouter();
  const [to, setTo] = useState(locations[0]?.id ?? NONE);
  const [from, setFrom] = useState(month);
  const { state, submit, retry } = useSubmit((idempotencyKey) => transferEmployeeAction({ idempotencyKey, employeeId, toLocationId: to || null, fromMonth: from }),
    { onDone: () => router.refresh() });
  return (
    <Block title={t('card.transfer')}>
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <FormStatus state={state} onRetry={retry} />
        <select aria-label={t('card.transferTo')} value={to} className={INPUT} onChange={(e) => setTo(e.target.value)}>
          <option value={NONE}>{t('hire.officeOption')}</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <label className="block space-y-1">
          <span className="text-small font-semibold">{t('card.fromMonth')}</span>
          <input type="month" value={from} className={INPUT} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <FieldError messageKey={state.kind === 'invalid' ? state.error.messageKey : null} />
        <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'}>{t('card.transferSend')}</button>
        {state.kind === 'done' && <p role="status">{state.data.applied ? t('card.transferApplied') : t('card.transferRequested')}</p>}
      </form>
    </Block>
  );
}

export function CancelTransferButton({ assignmentId }: { assignmentId: Id }) {
  const t = useTranslations('payroll.screen');
  const router = useRouter();
  const { state, submit, retry } = useSubmit((idempotencyKey) => cancelTransferAction({ idempotencyKey, assignmentId }), { onDone: () => router.refresh() });
  return (
    <>
      <FormStatus state={state} onRetry={retry} />
      <button type="button" className={SECONDARY_BUTTON} disabled={state.kind === 'sending'} onClick={() => void submit()}>{t('card.cancelTransfer')}</button>
    </>
  );
}

/** Связь карточки с учёткой или работником с PIN: один человек — одна карточка. */
export function LinkForm({ employeeId, users, workers }: { employeeId: Id; users: { id: Id; name: string }[]; workers: { id: Id; name: string }[] }) {
  const t = useTranslations('payroll.screen');
  const router = useRouter();
  const [userId, setUserId] = useState(NONE);
  const [workerId, setWorkerId] = useState(NONE);
  const { state, submit, retry } = useSubmit(() => linkAccountAction({ employeeId, userId: userId || null, workerId: workerId || null }), { onDone: () => router.refresh() });
  return (
    <Block title={t('card.linked')}>
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <FormStatus state={state} onRetry={retry} />
        <select aria-label={t('card.linkUser')} value={userId} className={INPUT} onChange={(e) => setUserId(e.target.value)}>
          <option value={NONE}>{t('card.linkNone')}</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <select aria-label={t('card.linkWorker')} value={workerId} className={INPUT} onChange={(e) => setWorkerId(e.target.value)}>
          <option value={NONE}>{t('card.linkNone')}</option>
          {workers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
        <FieldError messageKey={state.kind === 'invalid' ? state.error.messageKey : null} />
        <button type="submit" className={SECONDARY_BUTTON} disabled={state.kind === 'sending' || (!userId && !workerId)}>{t('card.link')}</button>
        {state.kind === 'done' && <p role="status">{t('card.linkSaved')}</p>}
      </form>
    </Block>
  );
}
