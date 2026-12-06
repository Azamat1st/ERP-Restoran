'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Money } from '@/domain/platform/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { acceptReturnAction, checkAdvanceAction, decideAdvanceAction, issueAdvanceAction, setLimitAction } from './actions';

type Option = { id: string; label: string };
type Step = 'check' | 'approve' | 'second_approve';
type Source = 'main_cash' | 'bank_account';

/** Выдача подотчёта закупщику из главной кассы или со счёта ИП (M-39); утверждение — по цепочке в списке ниже. */
export function IssueAdvanceForm({ currencySymbol, purchasers, accounts }: { currencySymbol: string; purchasers: Option[]; accounts: Option[] }) {
  const t = useTranslations('advances.acc');
  const router = useRouter();
  const [purchaserUserId, setPurchaser] = useState('');
  const [source, setSource] = useState<Source>('main_cash');
  const [bankAccountId, setBank] = useState('');
  const [amount, setAmount] = useState<Money | null>(null);
  const [comment, setComment] = useState('');
  const send = useSubmit<unknown>((idempotencyKey) => issueAdvanceAction({ idempotencyKey, purchaserUserId, amount: amount ?? 0, source,
    bankAccountId: source === 'bank_account' ? bankAccountId || null : null, comment: comment.trim() || null }), { onDone: () => router.refresh() });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="advance-issue-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('issueTitle')}</h2>
      <label className="block text-small font-semibold text-ink">{t('purchaser')}
        <select name="purchaser" value={purchaserUserId} onChange={(e) => setPurchaser(e.target.value)} className={`${INPUT} mt-1`}>
          <option value="" />
          {purchasers.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <label className="block text-small font-semibold text-ink">{t('source')}
        <select name="source" value={source} onChange={(e) => setSource(e.target.value as Source)} className={`${INPUT} mt-1`}>
          <option value="main_cash">{t('sourceMain')}</option>
          <option value="bank_account">{t('sourceBank')}</option>
        </select>
      </label>
      {source === 'bank_account' && (
        <label className="block text-small font-semibold text-ink">{t('bankAccount')}
          <select name="bankAccount" value={bankAccountId} onChange={(e) => setBank(e.target.value)} className={`${INPUT} mt-1`}>
            <option value="" />
            {accounts.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
      )}
      <MoneyInput label={t('amount')} name="advanceAmount" value={null} onChange={setAmount} currencySymbol={currencySymbol} />
      <label className="block text-small font-semibold text-ink">{t('comment')}
        <input value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <FormStatus state={send.state} onRetry={send.retry} />
      {send.state.kind === 'done' ? <p className="text-body font-semibold" data-testid="advance-issued">{t('issued')}</p>
        : <button type="submit" className={PRIMARY_BUTTON} disabled={!amount || !purchaserUserId || send.state.kind === 'sending'}>{t('issue')}</button>}
    </form>
  );
}

/** Шаги по одному подотчёту: утвердить или отклонить выдачу, принять возврат, проверить и закрыть (M-40 – M-43). */
export function AdvanceRowActions(props: { advanceId: string; approval: { docId: string; step: string } | null; returnPending: boolean; canCheck: boolean }) {
  const t = useTranslations('advances.acc');
  const router = useRouter();
  const onDone = () => router.refresh();
  const approve = useSubmit<unknown>(() => decideAdvanceAction({ docId: props.approval?.docId ?? '', step: (props.approval?.step ?? 'check') as Step, decision: 'approved' }), { onDone });
  const refuse = useSubmit<unknown>(() => decideAdvanceAction({ docId: props.approval?.docId ?? '', step: (props.approval?.step ?? 'check') as Step, decision: 'rejected', comment: t('refuseReason') }), { onDone });
  const accept = useSubmit<unknown>(() => acceptReturnAction({ advanceId: props.advanceId }), { onDone });
  const check = useSubmit<unknown>(() => checkAdvanceAction({ advanceId: props.advanceId }), { onDone });
  const busy = [approve, refuse, accept, check].some((s) => s.state.kind === 'sending');
  const failed = [approve, refuse, accept, check].find((s) => s.state.kind !== 'idle' && s.state.kind !== 'done' && s.state.kind !== 'sending');
  return (
    <div className="space-y-2" data-testid="advance-actions">
      {failed && <FormStatus state={failed.state} onRetry={failed.retry} />}
      <div className="flex flex-wrap gap-2">
        {props.approval && <button type="button" className={PRIMARY_BUTTON} disabled={busy} data-testid="advance-approve" onClick={() => void approve.submit()}>{t('approve')}</button>}
        {props.approval && <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => void refuse.submit()}>{t('refuse')}</button>}
        {props.returnPending && <button type="button" className={PRIMARY_BUTTON} disabled={busy} data-testid="advance-accept-return" onClick={() => void accept.submit()}>{t('acceptReturn')}</button>}
        {props.canCheck && <button type="button" className={PRIMARY_BUTTON} disabled={busy} data-testid="advance-check" onClick={() => void check.submit()}>{t('check')}</button>}
      </div>
    </div>
  );
}

/** Личный лимит подотчёта закупщика (M.3.5): новое значение действует с момента сохранения. */
export function LimitForm({ purchaserUserId, currencySymbol }: { purchaserUserId: string; currencySymbol: string }) {
  const t = useTranslations('advances.acc');
  const router = useRouter();
  const [limit, setLimit] = useState<Money | null>(null);
  const send = useSubmit<unknown>(() => setLimitAction({ purchaserUserId, limit: limit ?? 0 }), { onDone: () => router.refresh() });
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <MoneyInput label={t('limitTitle')} name={`limit-${purchaserUserId}`} value={null} onChange={setLimit} currencySymbol={currencySymbol} />
      <button type="submit" className={SECONDARY_BUTTON} disabled={!limit || send.state.kind === 'sending'}>{t('limitSet')}</button>
      {send.state.kind === 'done' && <span className="text-small text-ink-muted">{t('limitSaved')}</span>}
    </form>
  );
}
