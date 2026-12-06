'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FormStatus } from '@/ui/kit/FormStatus';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { disableAndTransferAction, setServedLocationsAction, setUserActiveAction } from '../actions';

type Option = { id: string; label: string };

/** Точки менеджера кассы: отмеченные; ничего не отмечено — все рестораны и Маркет (M-1). */
export function ServedLocations({ userId, options, selected }: { userId: string; options: Option[]; selected: string[] }) {
  const t = useTranslations('network.users');
  const router = useRouter();
  const [chosen, setChosen] = useState<string[]>(selected);
  const { state, submit, retry } = useSubmit(() => setServedLocationsAction(userId, chosen), { onDone: () => router.refresh() });
  const toggle = (id: string) => setChosen((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-body font-semibold text-ink">{t('servedTitle')}</legend>
      <p className="text-small text-ink-muted">{t('servedHint')}</p>
      <FormStatus state={state} onRetry={retry} />
      {options.map((o) => (
        <label key={o.id} className="flex min-h-tap items-center gap-3 text-body text-ink">
          <input type="checkbox" className="size-6" checked={chosen.includes(o.id)} onChange={() => toggle(o.id)} />
          {o.label}
        </label>
      ))}
      <button type="button" disabled={state.kind === 'sending'} onClick={() => void submit()} className={SECONDARY_BUTTON}>{t('servedSave')}</button>
    </fieldset>
  );
}

/** «Отключить и передать»: выбор человека той же роли и подтверждение; ИП, точки и тревоги переходят ему. */
export function TransferAccess({ fromUserId, fromName, candidates }: { fromUserId: string; fromName: string; candidates: Option[] }) {
  const t = useTranslations('network.users');
  const router = useRouter();
  const [toUserId, setToUserId] = useState(candidates[0]?.id ?? '');
  const [asking, setAsking] = useState(false);
  const { state, submit, retry } = useSubmit(() => disableAndTransferAction(fromUserId, toUserId), {
    onDone: () => { setAsking(false); router.refresh(); },
  });
  return (
    <section className="flex flex-col gap-2" aria-label={t('transferTitle')}>
      <h3 className="text-body font-semibold text-ink">{t('transferTitle')}</h3>
      <p className="text-small text-ink-muted">{t('transferHint')}</p>
      {candidates.length === 0 ? <p className="text-small text-ink-muted">{t('transferNobody')}</p> : (
        <>
          <label className="flex flex-col gap-1 text-body font-semibold text-ink">
            {t('transferTo')}
            <select value={toUserId} onChange={(e) => setToUserId(e.target.value)} className={INPUT}>
              {candidates.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <FormStatus state={state} onRetry={retry} />
          <button type="button" onClick={() => setAsking(true)} className={SECONDARY_BUTTON}>{t('transferConfirm')}</button>
          <ConfirmSheet open={asking} onClose={() => setAsking(false)} onConfirm={() => void submit()} busy={state.kind === 'sending'}
            title={t('transferAsk', { name: fromName })} consequence={t('transferConsequence', { name: fromName })}
            confirmLabel={t('transferConfirm')} cancelLabel={t('transferBack')} />
        </>
      )}
    </section>
  );
}


/** «Отключить» учётку: опасное в одно нажатие идёт через ConfirmSheet (U.3.7, строка 27); «Включить» — обычная кнопка. */
export function DeactivateUser({ userId, name }: { userId: string; name: string }) {
  const t = useTranslations('network.users');
  const tState = useTranslations('identity.state');
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const { state, submit, retry } = useSubmit(() => setUserActiveAction(userId, false), {
    onDone: () => { setAsking(false); router.refresh(); },
  });
  return (
    <span className="inline-flex flex-col gap-1">
      <FormStatus state={state} onRetry={retry} />
      <button type="button" onClick={() => setAsking(true)} className={SECONDARY_BUTTON}>{tState('deactivate')}</button>
      <ConfirmSheet open={asking} onClose={() => setAsking(false)} onConfirm={() => void submit()} busy={state.kind === 'sending'}
        title={t('deactivateAsk', { name })} consequence={t('deactivateConsequence', { name })}
        confirmLabel={tState('deactivate')} cancelLabel={t('deactivateBack')} />
    </span>
  );
}
