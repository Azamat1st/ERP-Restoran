'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cloneElement, isValidElement, useState } from 'react';
import { EMPLOYMENT_KINDS, PERCENT_BASES, RATE_KINDS, type EmploymentKind, type PercentBase, type RateKind } from '@/domain/payroll/types';
import type { Id } from '@/domain/platform/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT } from '@/ui/kit/tone';
import { submitEmployeeAction } from './actions';

const FORM_ID = 'hire-form';
const OFFICE = '';

export type HireFormProps = {
  /** Точки, куда можно оформить; пусто и `fixedLocationId` — управляющий своей точки. */
  locations: { id: Id; name: string }[];
  fixedLocationId: Id | null;
  legalEntities: { id: Id; name: string }[];
  /** Назначать ставку — право бухгалтерии: управляющий её не видит и не вводит. */
  canSetRate: boolean;
  currencySymbol: string;
  today: string;
  backHref: string;
};

type Draft = {
  fullName: string; phone: string; position: string; employment: EmploymentKind; locationId: string; employer: string; citizenship: string;
  hireDate: string; rateKind: RateKind; amount: number | null; percent: string; percentBase: PercentBase; normDays: string;
};

/** Заявка на приём сотрудника (M-69): управляющий — на свою точку без ставки, бухгалтерия — с точкой, ИП и ставкой. */
export function HireForm(props: HireFormProps) {
  const t = useTranslations('payroll.screen');
  const tAll = useTranslations();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>({
    fullName: '', phone: '', position: '', employment: 'unofficial', locationId: props.fixedLocationId ?? props.locations[0]?.id ?? OFFICE, employer: '',
    citizenship: '', hireDate: props.today, rateKind: 'monthly', amount: null, percent: '', percentBase: 'location_revenue', normDays: '',
  });
  const change = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const rate = !props.canSetRate ? null : draft.rateKind === 'percent'
    ? { kind: draft.rateKind, percent: Number(draft.percent.replace(',', '.')) || undefined, percentBase: draft.percentBase, effectiveFrom: draft.hireDate }
    : draft.amount ? { kind: draft.rateKind, amount: draft.amount, normDays: draft.rateKind === 'monthly' && draft.normDays ? Number(draft.normDays) : undefined, effectiveFrom: draft.hireDate } : null;
  const { state, submit, retry, fieldError } = useSubmit((idempotencyKey) => submitEmployeeAction({
    idempotencyKey, fullName: draft.fullName, phone: draft.phone || null, position: draft.position, employment: draft.employment,
    locationId: props.fixedLocationId ?? (draft.locationId || null), employerLegalEntityId: draft.employment === 'official' ? draft.employer || null : null,
    citizenship: draft.citizenship || null, hireDate: draft.hireDate, rate,
  }), { onDone: () => router.push(props.backHref) });
  const showEmployer = draft.employment === 'official';
  const employments = props.canSetRate ? EMPLOYMENT_KINDS : (['unofficial'] as const);
  const field = (name: string, label: string, children: React.ReactNode) => (
    <label className="block space-y-1">
      <span className="text-small font-semibold text-ink">{label}</span>
      {isValidElement<{ 'aria-invalid'?: boolean }>(children) && fieldError(name) ? cloneElement(children, { 'aria-invalid': true }) : children}
      <FieldError messageKey={fieldError(name)} />
    </label>
  );
  return (
    <Screen titleKey="payroll.screen.hireTitle" backHref={props.backHref} primaryAction={{ labelKey: 'payroll.screen.hire.send', form: FORM_ID, disabled: state.kind === 'sending' }}>
      <FormStatus state={state} onRetry={retry} />
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {!props.canSetRate && <p className="text-small text-ink-muted">{t('hire.managerNote')}</p>}
        {field('fullName', t('hire.fullName'), <input name="fullName" value={draft.fullName} className={INPUT} onChange={(e) => change({ fullName: e.target.value })} />)}
        {field('phone', t('hire.phone'), <input name="phone" type="tel" inputMode="tel" value={draft.phone} className={INPUT} onChange={(e) => change({ phone: e.target.value })} />)}
        {field('position', t('hire.position'), <input name="position" value={draft.position} className={INPUT} onChange={(e) => change({ position: e.target.value })} />)}
        {field('employment', t('hire.employment'), (
          <select name="employment" value={draft.employment} className={INPUT} onChange={(e) => change({ employment: e.target.value as EmploymentKind })}>
            {employments.map((k) => <option key={k} value={k}>{t(`employment.${k}`)}</option>)}
          </select>
        ))}
        {showEmployer && props.legalEntities.length === 0 && (
          <div className="space-y-2 rounded-control bg-surface p-3 text-body" data-testid="hire-no-employer">
            <p className="text-small font-semibold text-ink">{t('hire.employer')}</p>
            <p>{t('hire.noEmployer')}</p>
            <FieldError messageKey={fieldError('employerLegalEntityId')} />
            <Link href="/a/money/acquiring" className="font-semibold underline">{t('hire.addEmployer')}</Link>
          </div>
        )}
        {showEmployer && props.legalEntities.length > 0 && field('employerLegalEntityId', t('hire.employer'), (
          <select name="employer" value={draft.employer} className={INPUT} onChange={(e) => change({ employer: e.target.value })}>
            <option value="">{t('hire.choose')}</option>
            {props.legalEntities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        ))}
        {props.fixedLocationId === null && field('locationId', t('hire.location'), (
          <select name="locationId" value={draft.locationId} className={INPUT} onChange={(e) => change({ locationId: e.target.value })}>
            <option value={OFFICE}>{t('hire.officeOption')}</option>
            {props.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        ))}
        {field('citizenship', t('hire.citizenship'), <input name="citizenship" value={draft.citizenship} className={INPUT} onChange={(e) => change({ citizenship: e.target.value })} />)}
        {field('hireDate', t('hire.hireDate'), <input name="hireDate" type="date" value={draft.hireDate} className={INPUT} onChange={(e) => change({ hireDate: e.target.value })} />)}
        {props.canSetRate && (
          <>
            {field('rate', t('hire.rateKind'), (
              <select name="rateKind" value={draft.rateKind} className={INPUT} onChange={(e) => change({ rateKind: e.target.value as RateKind })}>
                {RATE_KINDS.map((k) => <option key={k} value={k}>{t(`rateKind.${k}`)}</option>)}
              </select>
            ))}
            {draft.rateKind === 'percent' ? (
              <>
                {field('percent', t('hire.percent'), <input name="percent" inputMode="decimal" value={draft.percent} className={INPUT} onChange={(e) => change({ percent: e.target.value })} />)}
                {field('percentBase', t('hire.percentBase'), (
                  <select name="percentBase" value={draft.percentBase} className={INPUT} onChange={(e) => change({ percentBase: e.target.value as PercentBase })}>
                    {PERCENT_BASES.map((b) => <option key={b} value={b}>{t(`percentBase.${b}`)}</option>)}
                  </select>
                ))}
              </>
            ) : (
              <>
                <MoneyInput name="amount" label={t('hire.amount')} value={draft.amount} currencySymbol={props.currencySymbol} onChange={(amount) => change({ amount })} errorKey={fieldError('amount')} />
                {draft.rateKind === 'monthly' && field('normDays', t('hire.normDays'), <input name="normDays" inputMode="numeric" value={draft.normDays} className={INPUT} onChange={(e) => change({ normDays: e.target.value })} />)}
              </>
            )}
          </>
        )}
        {state.kind === 'invalid' && state.error.messageKey && !Object.keys(state.error.fields ?? {}).length && <FieldError messageKey={state.error.messageKey} />}
        {state.kind === 'done' && <p role="status" className="text-body">{tAll('payroll.screen.hire.sent')}</p>}
      </form>
    </Screen>
  );
}
