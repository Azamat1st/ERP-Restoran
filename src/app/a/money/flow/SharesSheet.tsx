'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Sheet } from '@/ui/kit/Sheet';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { setSharesAction } from './founderActions';

/** `pct: null` — у учредителя ещё нет доли (новый после прошлой установки): поле пустое. */
type Founder = { userId: string; name: string; pct: number | null };
const LABEL = 'mb-1 block text-body font-semibold text-ink';
const toPct = (raw: string): number => Number(raw.replace(',', '.').trim());

/** «Изменить доли» (D16): проценты по нынешним учредителям и месяц, с которого они действуют; прошлые и оплаченные месяцы не меняются. */
export function SharesSheet({ founders, defaultMonth }: { founders: Founder[]; defaultMonth: string }) {
  const t = useTranslations('founders.ui');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [fromMonth, setFromMonth] = useState(defaultMonth);
  const [pcts, setPcts] = useState<Record<string, string>>(() => Object.fromEntries(founders.map((f) => [f.userId, f.pct === null ? '' : String(f.pct)])));
  const { state, submit, retry, fieldError } = useSubmit(async (idempotencyKey) => setSharesAction({
    idempotencyKey, fromMonth, shares: founders.map((f) => ({ userId: f.userId, pct: toPct(pcts[f.userId] ?? '') })),
  }), { onDone: () => { setOpen(false); router.refresh(); } });
  return (
    <>
      <button type="button" className={SECONDARY_BUTTON} onClick={() => setOpen(true)} data-testid="edit-shares">{t('profit.editShares')}</button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t('profit.sharesTitle')}>
        <form className="space-y-3" data-testid="shares-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <FormStatus state={state} onRetry={retry} />
          {founders.map((f, i) => (
            <div key={f.userId}>
              <label htmlFor={`share-${i}`} className={LABEL}>{f.name}, %</label>
              <input id={`share-${i}`} className={INPUT} inputMode="decimal" autoComplete="off" data-autofocus={i === 0 ? true : undefined}
                value={pcts[f.userId] ?? ''} onChange={(e) => setPcts((prev) => ({ ...prev, [f.userId]: e.target.value }))} />
            </div>
          ))}
          <p className="text-small text-ink-muted">{t('profit.sharesHint')}</p>
          <FieldError messageKey={fieldError('shares')} />
          <div>
            <label htmlFor="shares-from" className={LABEL}>{t('profit.sharesFromMonth')}</label>
            <input id="shares-from" type="month" className={INPUT} value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} />
            <FieldError messageKey={fieldError('fromMonth')} />
          </div>
          <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'}>{t('profit.saveShares')}</button>
        </form>
      </Sheet>
    </>
  );
}
