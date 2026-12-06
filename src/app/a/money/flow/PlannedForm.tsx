'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { createPlannedAction } from './founderActions';

type Option = { value: string; label: string };
const LABEL = 'mb-1 block text-body font-semibold text-ink';

/** Новый плановый платёж или поступление (M-66, R49): направление, дата, сумма, точка или вся сеть, ИП, за что. */
export function PlannedForm({ entities, points, defaultLocationId, currencySymbol }: { entities: Option[]; points: Option[]; defaultLocationId: string; currencySymbol: string }) {
  const [generation, setGeneration] = useState(0);
  return <FormBody key={`${generation}-${defaultLocationId}`} entities={entities} points={points} defaultLocationId={defaultLocationId} currencySymbol={currencySymbol} onSaved={() => setGeneration((g) => g + 1)} />;
}

function FormBody({ entities, points, defaultLocationId, currencySymbol, onSaved }: { entities: Option[]; points: Option[]; defaultLocationId: string; currencySymbol: string; onSaved: () => void }) {
  const t = useTranslations('founders.ui');
  const router = useRouter();
  const [direction, setDirection] = useState<'out' | 'in'>('out');
  const [dueDate, setDueDate] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [legalEntityId, setLegalEntityId] = useState(entities[0]?.value ?? '');
  const [title, setTitle] = useState('');
  const [locationId, setLocationId] = useState(defaultLocationId);
  const { state, submit, retry, fieldError } = useSubmit(async (idempotencyKey) => createPlannedAction({
    idempotencyKey, direction, dueDate, amount: amount ?? 0, legalEntityId, title, locationId: locationId || null,
  }), { onDone: () => { router.refresh(); onSaved(); } });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="planned-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h2 className="text-h2">{t('newPlanned')}</h2>
      <FormStatus state={state} onRetry={retry} />
      <div>
        <label htmlFor="pl-direction" className={LABEL}>{t('f.direction')}</label>
        <select id="pl-direction" className={INPUT} value={direction} onChange={(e) => setDirection(e.target.value as 'out' | 'in')}>
          <option value="out">{t('direction.out')}</option>
          <option value="in">{t('direction.in')}</option>
        </select>
      </div>
      <div>
        <label htmlFor="pl-due" className={LABEL}>{t('f.dueDate')}</label>
        <input id="pl-due" type="date" className={INPUT} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        <FieldError messageKey={fieldError('dueDate')} />
      </div>
      <label className="block">
        <span className={LABEL}>{t('f.amount')}</span>
        <MoneyInput value={amount} onChange={setAmount} currencySymbol={currencySymbol} errorKey={fieldError('amount')} />
      </label>
      <div>
        <label htmlFor="pl-location" className={LABEL}>{t('f.location')}</label>
        <select id="pl-location" className={INPUT} value={locationId} onChange={(e) => setLocationId(e.target.value)}>
          <option value="">{t('wholeNetwork')}</option>
          {points.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <FieldError messageKey={fieldError('locationId')} />
      </div>
      <div>
        <label htmlFor="pl-entity" className={LABEL}>{t('f.entity')}</label>
        <select id="pl-entity" className={INPUT} value={legalEntityId} onChange={(e) => setLegalEntityId(e.target.value)}>{entities.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        <FieldError messageKey={fieldError('legalEntityId')} />
      </div>
      <div>
        <label htmlFor="pl-title" className={LABEL}>{t('f.title')}</label>
        <input id="pl-title" className={INPUT} autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
        <FieldError messageKey={fieldError('title')} />
      </div>
      <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'}>{t('createPlanned')}</button>
    </form>
  );
}
