'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { PhotoSlot, SelectField } from '@/app/l/report/fields';
import type { IssueResult } from '@/domain/cash';
import type { Id, Locale, Money } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';
import { expenseAction } from '../actions';

type Props = { articles: { id: Id; name: string }[]; max: Money; currencySymbol: string };

/** Расход менеджера: статья, сумма, фото чека. Выше порога расход не проходит сразу, а уходит гл. бухгалтеру — экран говорит это прямо. */
export function ExpenseForm({ articles, max, currencySymbol }: Props) {
  const t = useTranslations('transfers.ui');
  const router = useRouter();
  const locale = useLocale() as Locale;
  const [articleId, setArticleId] = useState<string | null>(null);
  const [amount, setAmount] = useState<Money | null>(null);
  const [receiptFileId, setReceiptFileId] = useState<Id | null>(null);
  const send = useSubmit<IssueResult>((idempotencyKey) => expenseAction({ idempotencyKey, amount: amount ?? 0, articleId: articleId ?? '', receiptFileId: receiptFileId ?? '' }), { onDone: () => router.refresh() });
  if (max <= 0) return null;
  const done = send.state.kind === 'done' ? send.state.data : null;
  const ready = Boolean(articleId && amount && receiptFileId) && send.state.kind !== 'sending';
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="expense-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('expenseTitle')}</h2>
      <p className="text-small text-ink-muted">{t('expenseHint')}</p>
      <SelectField label={t('article')} placeholder={t('choose')} value={articleId} onChange={setArticleId} options={articles.map((a) => ({ id: a.id, label: a.name }))} />
      <MoneyInput label={t('amount')} name="amount" value={null} onChange={setAmount} currencySymbol={currencySymbol} />
      <PhotoSlot purpose="receipt" label={t('receipt')} fileId={receiptFileId} onUploaded={setReceiptFileId} onRemoved={() => setReceiptFileId(null)} />
      <FormStatus state={send.state} onRetry={send.retry} />
      {done ? (
        <p className="text-body font-semibold" data-testid={done.status === 'awaiting_approval' ? 'expense-awaiting' : 'expense-done'}>
          {done.status === 'awaiting_approval' ? t('expenseAwaiting', { max: formatMoney(max, { locale, symbol: currencySymbol }) }) : t('expenseDone')}
        </p>
      ) : <button type="submit" className={PRIMARY_BUTTON} disabled={!ready}>{t('expenseSend')}</button>}
    </form>
  );
}
