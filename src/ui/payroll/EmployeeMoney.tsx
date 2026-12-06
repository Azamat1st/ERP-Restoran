'use client';

import { useRouter } from 'next/navigation';
import { formatDate } from '@/i18n/format';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DEBT_KINDS, type DebtKind } from '@/domain/payroll/types';
import { DEBT_DECISIONS, DISMISS_REASONS, FINAL_PAY_KINDS, type DebtDecision, type DismissReason, type FinalPayKind } from '@/domain/payroll/payouts/types';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { addEmployeeDebtAction, decideDismissalAction, issueSalaryAdvanceAction, prepareDismissalAction } from './payoutActions';

/** Виды, которыми вносят начальный остаток; гашения (`offset`, `write_off`) — не долг. */
const OPENING_KINDS = DEBT_KINDS.filter((k) => k !== 'offset' && k !== 'write_off');

function Block({ title, testId, children }: { title: string; testId: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-card bg-white p-4" data-testid={testId}>
      <h2 className="text-h2">{title}</h2>
      {children}
    </section>
  );
}

/** «Выдать аванс» (M-102): сотрудник, расчётный месяц, сумма; выше порога — отметка «согласовано». Подтверждение — подпись на печатной форме выдачи. */
export function AdvanceForm({ employeeId, month, currencySymbol }: { employeeId: Id; month: string; currencySymbol: string }) {
  const t = useTranslations('payroll.money');
  const router = useRouter();
  const [m, setM] = useState(month);
  const [amount, setAmount] = useState<number | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const { state, submit, retry, fieldError } = useSubmit((idempotencyKey) => issueSalaryAdvanceAction({ idempotencyKey, employeeId, month: m, amount: amount ?? 0, acknowledged }),
    { onDone: () => { setAmount(null); setAcknowledged(false); router.refresh(); } });
  return (
    <Block title={t('advance.title')} testId="employee-advance">
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <FormStatus state={state} onRetry={retry} />
        <label className="block space-y-1">
          <span className="text-small font-semibold">{t('advance.month')}</span>
          <input type="month" value={m} className={INPUT} onChange={(e) => setM(e.target.value)} />
        </label>
        <MoneyInput label={t('advance.amount')} value={amount} currencySymbol={currencySymbol} onChange={setAmount} errorKey={fieldError('amount')} />
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-1 size-5" />
          <span className="text-small">{t('advance.acknowledged')}</span>
        </label>
        <p className="text-small text-ink-muted">{t('advance.hint')}</p>
        <button type="submit" className={PRIMARY_BUTTON} data-testid="advance-submit" disabled={state.kind === 'sending' || !amount}>{t('advance.submit')}</button>
        {state.kind === 'done' && (
          <p role="status" data-testid="advance-done" className="space-x-3">
            <span>{t('advance.done')}</span>
            <a href={`/money/doc/${state.data.docId}/print`} target="_blank" rel="noreferrer" className="font-semibold underline" data-testid="advance-print">{t('advance.print')}</a>
          </p>
        )}
      </form>
    </Block>
  );
}

/** Начальный долг сотрудника (M-8): повтор ключа не задваивает — ключ создаётся при открытии формы. */
export function OpeningDebtForm({ employeeId, currencySymbol }: { employeeId: Id; currencySymbol: string }) {
  const t = useTranslations('payroll.money');
  const router = useRouter();
  const [kind, setKind] = useState<DebtKind>('to_collect');
  const [amount, setAmount] = useState<number | null>(null);
  const [comment, setComment] = useState(t('debt.defaultComment'));
  const { state, submit, retry, fieldError } = useSubmit((idempotencyKey) => addEmployeeDebtAction({ idempotencyKey, employeeId, kind, amount: amount ?? 0, comment }),
    { onDone: () => router.refresh() });
  return (
    <Block title={t('debt.title')} testId="employee-debt-form">
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <FormStatus state={state} onRetry={retry} />
        <select aria-label={t('debt.kind')} value={kind} className={INPUT} onChange={(e) => setKind(e.target.value as DebtKind)}>
          {OPENING_KINDS.map((k) => <option key={k} value={k}>{t(`debt.kinds.${k}`)}</option>)}
        </select>
        <MoneyInput label={t('debt.amount')} value={amount} currencySymbol={currencySymbol} onChange={setAmount} errorKey={fieldError('amount')} />
        <input aria-label={t('debt.comment')} value={comment} maxLength={500} className={INPUT} onChange={(e) => setComment(e.target.value)} />
        <button type="submit" className={PRIMARY_BUTTON} data-testid="debt-submit" disabled={state.kind === 'sending' || !amount}>{t('debt.submit')}</button>
        {state.kind === 'done' && <p role="status" data-testid="debt-done">{t('debt.done')}</p>}
      </form>
    </Block>
  );
}

type FinalLineDraft = { kind: FinalPayKind; amount: number | null; reason: string };
const EMPTY_LINE: FinalLineDraft = { kind: 'vacation_comp', amount: null, reason: '' };

/** Строки окончательного расчёта — только у официального сотрудника (отпускные, компенсация, больничные). */
function FinalLinesEditor({ lines, onChange, currencySymbol }: { lines: readonly FinalLineDraft[]; onChange: (next: readonly FinalLineDraft[]) => void; currencySymbol: string }) {
  const t = useTranslations('payroll.money');
  const ts = useTranslations('payroll.sheet');
  const patch = (index: number, change: Partial<FinalLineDraft>) => onChange(lines.map((l, i) => (i === index ? { ...l, ...change } : l)));
  return (
    <div className="space-y-3" data-testid="dismiss-final-lines">
      <p className="text-small font-semibold">{t('dismiss.finalLines')}</p>
      {lines.map((line, index) => (
        <div key={index} className="space-y-2 rounded-card border border-line p-3">
          <select aria-label={t('dismiss.lineKind')} value={line.kind} className={INPUT} onChange={(e) => patch(index, { kind: e.target.value as FinalPayKind })}>
            {FINAL_PAY_KINDS.map((k) => <option key={k} value={k}>{ts(`adjKind.${k}`)}</option>)}
          </select>
          <MoneyInput label={t('dismiss.lineAmount')} value={line.amount} currencySymbol={currencySymbol} onChange={(amount) => patch(index, { amount })} />
          <input aria-label={t('dismiss.lineReason')} placeholder={t('dismiss.lineReason')} value={line.reason} maxLength={300} className={INPUT} onChange={(e) => patch(index, { reason: e.target.value })} />
          <button type="button" className={SECONDARY_BUTTON} onClick={() => onChange(lines.filter((_, i) => i !== index))}>{t('dismiss.removeLine')}</button>
        </div>
      ))}
      <button type="button" className={SECONDARY_BUTTON} data-testid="dismiss-add-line" onClick={() => onChange([...lines, EMPTY_LINE])}>{t('dismiss.addLine')}</button>
    </div>
  );
}

/**
 * «Уволить»: дата, причина, решение по долгу (удержать / простить / оставить), у официального — строки окончательного расчёта.
 * Готовит гл. бухгалтер, решает учредитель.
 */
export function DismissForm({ employeeId, today, isOfficial, currencySymbol }: { employeeId: Id; today: string; isOfficial: boolean; currencySymbol: string }) {
  const t = useTranslations('payroll.money');
  const td = useTranslations('payroll.dismiss');
  const ts = useTranslations('payroll.sheet');
  const router = useRouter();
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState<DismissReason>('own_wish');
  const [decision, setDecision] = useState<DebtDecision>('leave');
  const [comment, setComment] = useState('');
  const [lines, setLines] = useState<readonly FinalLineDraft[]>([]);
  const finalLines = isOfficial ? lines.filter((l) => l.amount).map((l) => ({ kind: l.kind, amount: l.amount as number, reason: l.reason.trim() || ts(`adjKind.${l.kind}`) })) : [];
  const { state, submit, retry } = useSubmit((idempotencyKey) => prepareDismissalAction({ idempotencyKey, employeeId, date, reason, debtDecision: decision, comment: comment || null, finalLines }),
    { onDone: () => router.refresh() });
  return (
    <Block title={t('dismiss.title')} testId="employee-dismiss">
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <FormStatus state={state} onRetry={retry} />
        <input type="date" aria-label={t('dismiss.date')} value={date} className={INPUT} onChange={(e) => setDate(e.target.value)} />
        <select aria-label={t('dismiss.reason')} value={reason} className={INPUT} onChange={(e) => setReason(e.target.value as DismissReason)}>
          {DISMISS_REASONS.map((r) => <option key={r} value={r}>{td(`reason.${r}`)}</option>)}
        </select>
        <select aria-label={t('dismiss.debtDecision')} value={decision} className={INPUT} data-testid="dismiss-decision" onChange={(e) => setDecision(e.target.value as DebtDecision)}>
          {DEBT_DECISIONS.map((d) => <option key={d} value={d}>{t(`dismiss.decision.${d}`)}</option>)}
        </select>
        {isOfficial && <FinalLinesEditor lines={lines} onChange={setLines} currencySymbol={currencySymbol} />}
        <input aria-label={t('dismiss.comment')} placeholder={t('dismiss.comment')} value={comment} maxLength={500} className={INPUT} onChange={(e) => setComment(e.target.value)} />
        <FieldError messageKey={state.kind === 'invalid' ? state.error.messageKey : null} />
        <button type="submit" className={SECONDARY_BUTTON} data-testid="dismiss-submit" disabled={state.kind === 'sending'}>{t('dismiss.submit')}</button>
        {state.kind === 'done' && <p role="status" data-testid="dismiss-done">{t('dismiss.proposed')}</p>}
      </form>
    </Block>
  );
}

/** Решение учредителя по предложенному увольнению. */
export function DismissDecision({ dismissalId, date, reason, debtDecision, canDecide }: { dismissalId: Id; date: string; reason: DismissReason; debtDecision: DebtDecision; canDecide: boolean }) {
  const t = useTranslations('payroll.money');
  const td = useTranslations('payroll.dismiss');
  const router = useRouter();
  const [rejectReason, setRejectReason] = useState('');
  const approve = useSubmit(() => decideDismissalAction({ dismissalId, decision: 'approved' }), { onDone: () => router.refresh() });
  const reject = useSubmit(() => decideDismissalAction({ dismissalId, decision: 'rejected', comment: rejectReason }), { onDone: () => router.refresh() });
  return (
    <Block title={t('dismiss.pendingTitle')} testId="employee-dismiss-pending">
      <p className="text-body">{t('dismiss.pendingText', { date: formatDate(date), reason: td(`reason.${reason}`), decision: t(`dismiss.decision.${debtDecision}`) })}</p>
      {canDecide ? (
        <div className="space-y-2">
          <FormStatus state={approve.state} onRetry={approve.retry} />
          <FormStatus state={reject.state} onRetry={reject.retry} />
          <button type="button" className={PRIMARY_BUTTON} data-testid="dismiss-approve" disabled={approve.state.kind === 'sending'} onClick={() => void approve.submit()}>{t('dismiss.approve')}</button>
          <input aria-label={t('dismiss.rejectReason')} placeholder={t('dismiss.rejectReason')} value={rejectReason} maxLength={500} className={INPUT} onChange={(e) => setRejectReason(e.target.value)} />
          <button type="button" className={SECONDARY_BUTTON} data-testid="dismiss-reject" disabled={rejectReason.trim().length < 3 || reject.state.kind === 'sending'} onClick={() => void reject.submit()}>{t('dismiss.reject')}</button>
        </div>
      ) : <p className="text-small text-ink-muted">{t('dismiss.waiting')}</p>}
    </Block>
  );
}
