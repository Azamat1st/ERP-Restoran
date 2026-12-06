'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit, type ActionResponse } from '@/ui/kit/submit';
import { PRIMARY_BUTTON } from '@/ui/kit/tone';
import { formatDate } from '@/i18n/format';

export type CandidateView = { id: string; date: string; amountLabel: string; counterparty: string | null; purpose: string | null; suggested: boolean };

/** Выбор строк выписки «зачислено» и запись сверки. Ключ повтора — на открытие формы: двойное нажатие не пишет вторую ревизию. */
export function ReconForm({ candidates, action }: { candidates: CandidateView[]; action: (lineIds: string[], idempotencyKey: string) => Promise<ActionResponse<unknown>> }) {
  const t = useTranslations('bank.recon');
  const tAll = useTranslations();
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>(() => candidates.filter((c) => c.suggested).map((c) => c.id));
  const [key] = useState(() => crypto.randomUUID());
  const { state, submit, retry } = useSubmit(() => action(picked, key), { onDone: () => router.refresh() });
  const toggle = (id: string) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }} data-testid="recon-form">
      <h3 className="text-h3">{t('candidates')}</h3>
      {candidates.length === 0 && <p className="text-small text-ink-muted">{t('noCandidates')}</p>}
      <ul className="space-y-2">
        {candidates.map((c) => (
          <li key={c.id}>
            <label className="flex min-h-tap items-start gap-3 rounded-card bg-white p-3">
              <input type="checkbox" className="mt-1 h-5 w-5" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} data-testid={`recon-line-${c.id}`} />
              <span className="flex-1 text-body"><span className="font-semibold">{c.amountLabel}</span> · {formatDate(c.date)}
                <span className="block text-small text-ink-muted">{[c.counterparty, c.purpose].filter(Boolean).join(' · ')}{c.suggested ? ` · ${t('suggested')}` : ''}</span></span>
            </label>
          </li>
        ))}
      </ul>
      <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'} data-testid="recon-submit">{t('submit')}</button>
      {state.kind === 'invalid' ? <p role="alert" className="text-small text-red-text">{tAll(state.error.messageKey, state.error.meta as Record<string, string | number> | undefined)}</p> : state.kind !== 'done' && <FormStatus state={state} onRetry={retry} />}
    </form>
  );
}
