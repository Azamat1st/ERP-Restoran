'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { auditAction, decideIssueAction, decideShortageAction, issueAction } from '@/app/cash/actions';
import type { BlindResult, IssueResult } from '@/domain/cash';
import type { Locale, Money } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';

type Option = { id: string; label: string };

/** Пересчёт главной кассы учредителем: слепо, книга и разница — после записи; подтверждает гл. бухгалтер. */
export function AuditForm({ currencySymbol }: { currencySymbol: string }) {
  const t = useTranslations('transfers');
  const router = useRouter();
  const locale = useLocale() as Locale;
  const [counted, setCounted] = useState<Money | null>(null);
  const send = useSubmit<BlindResult>((idempotencyKey) => auditAction({ idempotencyKey, counted: counted ?? 0 }), { onDone: () => router.refresh() });
  const done = send.state.kind === 'done' ? send.state.data : null;
  const fmt = (v: Money) => formatMoney(v, { locale, symbol: currencySymbol });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="audit-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('main.audit')}</h2>
      <p className="text-small text-ink-muted">{t('main.auditHint')}</p>
      <MoneyInput label={t('ui.counted')} name="counted" value={null} onChange={setCounted} currencySymbol={currencySymbol} />
      <FormStatus state={send.state} onRetry={send.retry} />
      {done ? <p className="text-body" data-testid="audit-result">{t('ui.book')}: {fmt(done.expected)} · {t('ui.diff')}: {fmt(done.diff)}</p>
        : <button type="submit" className={PRIMARY_BUTTON} disabled={!counted || send.state.kind === 'sending'}>{t('ui.record')}</button>}
    </form>
  );
}

type Purpose = 'encashment' | 'founder';

/** Выдача из главной кассы: инкассация на счёт или выплата учредителю; утверждение — по цепочке (экран «Ждут утверждения»). */
export function IssueForm({ currencySymbol, accounts, payees }: { currencySymbol: string; accounts: Option[]; payees: Option[] }) {
  const t = useTranslations('transfers.main');
  const router = useRouter();
  const [purpose, setPurpose] = useState<Purpose>('encashment');
  const [amount, setAmount] = useState<Money | null>(null);
  const [bankAccountId, setBank] = useState('');
  const [payeeUserId, setPayee] = useState('');
  const [comment, setComment] = useState('');
  const send = useSubmit<IssueResult>((idempotencyKey) => issueAction({ idempotencyKey, amount: amount ?? 0, purpose,
    bankAccountId: purpose === 'encashment' ? bankAccountId || null : null, payeeUserId: purpose === 'founder' ? payeeUserId || null : null, comment: comment.trim() || null }),
  { onDone: () => router.refresh() });
  const options = purpose === 'encashment' ? accounts : payees;
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="issue-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('issue')}</h2>
      <label className="block text-small font-semibold text-ink">{t('purpose')}
        <select name="purpose" value={purpose} onChange={(e) => setPurpose(e.target.value as Purpose)} className={`${INPUT} mt-1`}>
          <option value="encashment">{t('purposes.encashment')}</option>
          <option value="founder">{t('purposes.founder')}</option>
        </select>
      </label>
      <MoneyInput label={t('issue')} name="issueAmount" value={null} onChange={setAmount} currencySymbol={currencySymbol} />
      <label className="block text-small font-semibold text-ink">{purpose === 'encashment' ? t('bankAccount') : t('payee')}
        <select name="target" value={purpose === 'encashment' ? bankAccountId : payeeUserId} onChange={(e) => (purpose === 'encashment' ? setBank : setPayee)(e.target.value)} className={`${INPUT} mt-1`}>
          <option value="" />
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <label className="block text-small font-semibold text-ink">{t('comment')}
        <input value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <FormStatus state={send.state} onRetry={send.retry} />
      {send.state.kind === 'done' ? <p className="text-body font-semibold" data-testid="issue-done">{t('issued')}</p>
        : <button type="submit" className={PRIMARY_BUTTON} disabled={!amount || send.state.kind === 'sending'}>{t('issue')}</button>}
    </form>
  );
}

type Step = 'check' | 'approve' | 'second_approve';

/** Следующий шаг утверждения выдачи: «Утвердить» или «Отклонить». */
export function IssueDecision({ docId, step }: { docId: string; step: Step }) {
  const t = useTranslations('transfers.main');
  const router = useRouter();
  const onDone = () => router.refresh();
  const approve = useSubmit<{ docId: string; status: string }>(() => decideIssueAction({ docId, step, decision: 'approved' }), { onDone });
  const refuse = useSubmit<{ docId: string; status: string }>(() => decideIssueAction({ docId, step, decision: 'rejected', comment: t('refuse') }), { onDone });
  const busy = approve.state.kind === 'sending' || refuse.state.kind === 'sending';
  return (
    <div className="space-y-2" data-testid="issue-decision">
      <FormStatus state={approve.state} onRetry={approve.retry} />
      <FormStatus state={refuse.state} onRetry={refuse.retry} />
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void approve.submit()}>{t('approve')}</button>
        <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => void refuse.submit()}>{t('refuse')}</button>
      </div>
    </div>
  );
}

/** Недостача по акту приёма (решает учредитель): «Списать» — расход из главной кассы, «Удержать» — долг менеджера. */
export function ShortageButtons({ transferId }: { transferId: string }) {
  const t = useTranslations('transfers.main');
  const router = useRouter();
  const onDone = () => router.refresh();
  const writeOff = useSubmit<{ transferId: string; status: string }>(() => decideShortageAction({ transferId, decision: 'write_off' }), { onDone });
  const deduct = useSubmit<{ transferId: string; status: string }>(() => decideShortageAction({ transferId, decision: 'deduct' }), { onDone });
  const busy = writeOff.state.kind === 'sending' || deduct.state.kind === 'sending';
  return (
    <div className="space-y-2" data-testid="shortage-buttons">
      <FormStatus state={writeOff.state} onRetry={writeOff.retry} />
      <FormStatus state={deduct.state} onRetry={deduct.retry} />
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void writeOff.submit()}>{t('writeOff')}</button>
        <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => void deduct.submit()}>{t('deduct')}</button>
      </div>
    </div>
  );
}
