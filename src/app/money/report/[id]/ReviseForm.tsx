'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ShiftLineInput } from '@/domain/cash';
import type { Id, Money } from '@/domain/platform/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { reviseAction } from './actions';

type Props = {
  shiftId: Id;
  shiftLabel: string;
  lines: ShiftLineInput[];
  currencySymbol: string;
  /** Разрешение учредителя для закрытого отчёта. */
  closedEditId: Id | null;
};

/** Правка сданной смены: суммы строк меняются, остальное — как было; причина обязательна, прежние суммы остаются в истории. */
export function ReviseForm({ shiftId, shiftLabel, lines, currencySymbol, closedEditId }: Props) {
  const t = useTranslations('cashctl.card');
  const tk = useTranslations('cash.card.lineKind');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amounts, setAmounts] = useState<(Money | null)[]>(() => lines.map((l) => l.amount));
  const [reason, setReason] = useState('');
  const send = useSubmit<unknown>((idempotencyKey) => reviseAction({ idempotencyKey, shiftId, reason: reason.trim(), closedEditId,
    lines: lines.map((l, i) => ({ ...l, amount: amounts[i] ?? 0 })) }), { onDone: () => { setOpen(false); router.refresh(); } });
  if (!open) return <button type="button" className={SECONDARY_BUTTON} data-testid={`revise-open-${shiftId}`} onClick={() => setOpen(true)}>{t('revise', { shift: shiftLabel })}</button>;
  return (
    <form className="space-y-3 rounded-control border border-line p-3" data-testid="revise-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <p className="text-body font-semibold">{t('reviseTitle', { shift: shiftLabel })}</p>
      {lines.map((l, i) => (
        <MoneyInput key={`${l.kind}-${i}`} name={`line-${i}`} label={tk(l.kind)} value={l.amount} currencySymbol={currencySymbol}
          onChange={(v) => setAmounts((a) => a.map((x, j) => (j === i ? v : x)))} />
      ))}
      <label className="block text-small font-semibold text-ink">{t('reviseReason')}
        <input name="reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <FormStatus state={send.state} onRetry={send.retry} />
      <div className="grid grid-cols-2 gap-3">
        <button type="submit" className={PRIMARY_BUTTON} data-testid="revise-send" disabled={reason.trim().length < 3 || send.state.kind === 'sending'}>{t('reviseSend')}</button>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => setOpen(false)}>{t('cancel')}</button>
      </div>
    </form>
  );
}
