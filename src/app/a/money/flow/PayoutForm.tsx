'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { createPayoutAction } from './founderActions';

type Option = { value: string; label: string };
const LABEL = 'mb-1 block text-body font-semibold text-ink';

type Props = { founders: Option[]; accounts: Option[]; currencySymbol: string; thresholdText: string; defaultMonth: string };

/** Новая выплата учредителю (M-63): кому, сумма, за какой месяц прибыли (R51, по умолчанию прошлый), откуда (главная касса или счёт ИП), комментарий.
 * Порог двух подписей — подсказка под суммой. */
export function PayoutForm(props: Props) {
  const [generation, setGeneration] = useState(0);
  return <FormBody key={generation} {...props} onSaved={() => setGeneration((g) => g + 1)} />;
}

function FormBody({ founders, accounts, currencySymbol, thresholdText, defaultMonth, onSaved }: Props & { onSaved: () => void }) {
  const t = useTranslations('founders.ui');
  const router = useRouter();
  const [payeeUserId, setPayeeUserId] = useState(founders[0]?.value ?? '');
  const [source, setSource] = useState<'main_cash' | 'bank_account'>('main_cash');
  const [bankAccountId, setBankAccountId] = useState(accounts[0]?.value ?? '');
  const [amount, setAmount] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [profitMonth, setProfitMonth] = useState(defaultMonth);
  const { state, submit, retry, fieldError } = useSubmit(async (idempotencyKey) => createPayoutAction({
    idempotencyKey, amount: amount ?? 0, payeeUserId, profitMonth, source, bankAccountId: source === 'bank_account' ? bankAccountId : null, comment: comment || null,
  }), { onDone: () => { router.refresh(); onSaved(); } });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="payout-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h2 className="text-h2">{t('newPayout')}</h2>
      <FormStatus state={state} onRetry={retry} />
      <div>
        <label htmlFor="po-payee" className={LABEL}>{t('f.payee')}</label>
        <select id="po-payee" className={INPUT} value={payeeUserId} onChange={(e) => setPayeeUserId(e.target.value)}>{founders.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        <FieldError messageKey={fieldError('payeeUserId')} />
      </div>
      <label className="block">
        <span className={LABEL}>{t('f.amount')}</span>
        <MoneyInput value={amount} onChange={setAmount} currencySymbol={currencySymbol} errorKey={fieldError('amount')} />
        <span className="mt-1 block text-small text-ink-muted">{thresholdText}</span>
      </label>
      <div>
        <label htmlFor="po-month" className={LABEL}>{t('f.profitMonth')}</label>
        <input id="po-month" type="month" required className={INPUT} value={profitMonth} onChange={(e) => setProfitMonth(e.target.value)} />
        <FieldError messageKey={fieldError('profitMonth')} />
      </div>
      <div>
        <label htmlFor="po-source" className={LABEL}>{t('f.source')}</label>
        <select id="po-source" className={INPUT} value={source} onChange={(e) => setSource(e.target.value as 'main_cash' | 'bank_account')}>
          <option value="main_cash">{t('source.main_cash')}</option>
          {accounts.length > 0 && <option value="bank_account">{t('source.bank_account')}</option>}
        </select>
      </div>
      {source === 'bank_account' && (
        <div>
          <label htmlFor="po-account" className={LABEL}>{t('f.account')}</label>
          <select id="po-account" className={INPUT} value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>{accounts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          <FieldError messageKey={fieldError('bankAccountId')} />
        </div>
      )}
      <div>
        <label htmlFor="po-comment" className={LABEL}>{t('f.comment')}</label>
        <input id="po-comment" className={INPUT} autoComplete="off" value={comment} onChange={(e) => setComment(e.target.value)} />
        <FieldError messageKey={fieldError('comment')} />
      </div>
      <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'}>{t('createPayout')}</button>
    </form>
  );
}
