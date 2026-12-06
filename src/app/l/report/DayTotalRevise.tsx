'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ShiftFormData } from '@/domain/cash';
import type { DayTotal } from '@/domain/cash/types';
import type { Id, Money } from '@/domain/platform/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit, type SubmitState } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { reviseDayTotalAction } from './actions';

const MIN_REASON = 3;

export type Terminal = ShiftFormData['refs']['terminals'][number];
/** Суммы формы: наличные и карта по терминалам (ключ `''` — единственное поле «Карта», когда терминал один или его нет). */
export type Amounts = { cash: Money | null; card: Record<string, Money | null> };

/** Ошибка поля из ответа сервера (`fields.<поле>`). */
export const fieldOf = (state: SubmitState<unknown>, field: string) => (state.kind === 'invalid' ? state.error.fields?.[field] ?? null : null);

/** Суммы для команды: карта одной суммой или по терминалам — когда у точки их несколько. */
export function amountsInput(amounts: Amounts, terminals: Terminal[]) {
  const cardOf = (key: string) => amounts.card[key] ?? 0;
  return {
    cash: amounts.cash ?? 0,
    card: terminals.length > 1 ? null : cardOf(''),
    cardByTerminal: terminals.length > 1 ? terminals.map((term) => ({ terminalId: term.id, amount: cardOf(term.id) })) : null,
  };
}

/** Поля «Наличные» и «Карта»: при нескольких терминалах — поле на каждый. Ошибка карты — из поля `card` ответа сервера. */
export function AmountFields({ amounts, terminals, currencySymbol, onChange, cardError }: { amounts: Amounts; terminals: Terminal[]; currencySymbol: string;
  onChange: (next: Amounts) => void; cardError: string | null }) {
  const t = useTranslations('cash.dayTotal');
  const setCard = (key: string, v: Money | null) => onChange({ ...amounts, card: { ...amounts.card, [key]: v } });
  return (
    <>
      <MoneyInput name="cash" label={t('cash')} value={amounts.cash} currencySymbol={currencySymbol} onChange={(v) => onChange({ ...amounts, cash: v })} />
      {terminals.length > 1
        ? terminals.map((term, i) => <MoneyInput key={term.id} name={`card-${term.id}`} label={t('cardTerminal', { terminal: term.label })} value={amounts.card[term.id] ?? null}
            currencySymbol={currencySymbol} onChange={(v) => setCard(term.id, v)} errorKey={i === 0 ? cardError : null} />)
        : <MoneyInput name="card" label={t('card')} value={amounts.card[''] ?? null} currencySymbol={currencySymbol} onChange={(v) => setCard('', v)} errorKey={cardError} />}
    </>
  );
}

/**
 * «Исправить итог»: две суммы и причина → `cash.reviseDayTotal` (только смена `day_total`); прежние суммы остаются в истории отчёта.
 * На экране точки и в карточке отчёта; у закрытого отчёта — с разрешением учредителя (`closedEditId`).
 */
export function DayTotalRevise({ shiftId, total, terminals, currencySymbol, closedEditId = null }: { shiftId: Id; total: DayTotal | null; terminals: Terminal[];
  currencySymbol: string; closedEditId?: Id | null }) {
  const t = useTranslations('cash.dayTotal');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amounts, setAmounts] = useState<Amounts>(() => ({ cash: total?.cash ?? 0,
    card: terminals.length > 1 ? Object.fromEntries(terminals.map((term) => [term.id, total?.byTerminal.find((b) => b.terminalId === term.id)?.amount ?? 0])) : { '': total?.card ?? 0 } }));
  const [reason, setReason] = useState('');
  const send = useSubmit<unknown>((idempotencyKey) => reviseDayTotalAction({ idempotencyKey, shiftId, reason: reason.trim(), closedEditId, ...amountsInput(amounts, terminals) }),
    { onDone: () => { setOpen(false); router.refresh(); } });
  if (!open) return <button type="button" className={`${SECONDARY_BUTTON} w-full`} data-testid="day-total-revise" onClick={() => setOpen(true)}>{t('revise')}</button>;
  return (
    <form className="space-y-3 rounded-control border border-line p-3" data-testid="day-total-revise-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <p className="text-small text-ink-muted">{t('reviseHint')}</p>
      <AmountFields amounts={amounts} terminals={terminals} currencySymbol={currencySymbol} onChange={setAmounts} cardError={fieldOf(send.state, 'card')} />
      <label className="block text-small font-semibold text-ink">{t('reason')}
        <input name="reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <FormStatus state={send.state} onRetry={send.retry} />
      <div className="grid grid-cols-2 gap-3">
        <button type="submit" className={PRIMARY_BUTTON} disabled={reason.trim().length < MIN_REASON || send.state.kind === 'sending'}>{t('reviseSend')}</button>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => setOpen(false)}>{t('cancel')}</button>
      </div>
    </form>
  );
}
