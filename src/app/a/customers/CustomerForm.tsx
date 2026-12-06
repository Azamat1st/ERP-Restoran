'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cloneElement, isValidElement, useState, type ReactNode } from 'react';
import type { Id } from '@/domain/platform/types';
import { CUSTOMER_PAYMENT_DAYS_DEFAULT, type Customer } from '@/domain/sales/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT } from '@/ui/kit/tone';
import { createCustomerAction, updateCustomerAction } from './actions';

const FORM_ID = 'customer-form';
type Draft = { name: string; inn: string; phone: string; note: string; paymentDays: string };

const draftOf = (c: Customer | null): Draft => ({
  name: c?.name ?? '', inn: c?.inn ?? '', phone: c?.phone ?? '', note: c?.note ?? '', paymentDays: String(c?.paymentDays ?? CUSTOMER_PAYMENT_DAYS_DEFAULT),
});

/** Новый покупатель или правка реквизитов. Пустой срок оплаты — по умолчанию (новый) или без изменения (правка). */
export function CustomerForm({ customer, backHref }: { customer: Customer | null; backHref: string }) {
  const t = useTranslations('sales.customers');
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => draftOf(customer));
  const change = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const days = draft.paymentDays.trim();
  const fields = {
    name: draft.name, inn: draft.inn || null, phone: draft.phone || null, note: draft.note || null,
    paymentDays: days === '' ? undefined : Number(days.replace(',', '.')),
  };
  const { state, submit, retry, fieldError } = useSubmit<{ id: Id } | void>(
    (idempotencyKey) => (customer ? updateCustomerAction({ id: customer.id, ...fields }) : createCustomerAction({ idempotencyKey, ...fields })),
    { onDone: (data) => { router.push(`/a/customers/${customer?.id ?? (data as { id: Id }).id}`); router.refresh(); } },
  );
  const field = (name: keyof Draft, children: ReactNode) => (
    <label className="block space-y-1">
      <span className="text-small font-semibold text-ink">{t(`f.${name}`)}</span>
      {isValidElement<{ 'aria-invalid'?: boolean }>(children) && fieldError(name) ? cloneElement(children, { 'aria-invalid': true }) : children}
      <FieldError messageKey={fieldError(name)} />
    </label>
  );
  const input = (name: keyof Draft, extra: { inputMode?: 'numeric' | 'tel'; type?: string } = {}) => (
    <input name={name} value={draft[name]} className={INPUT} {...extra} onChange={(e) => change({ [name]: e.target.value })} />
  );
  return (
    <Screen titleKey={customer ? 'sales.customers.editTitle' : 'sales.customers.newTitle'} backHref={backHref}
      primaryAction={{ labelKey: 'sales.customers.save', form: FORM_ID, disabled: state.kind === 'sending' }}>
      <FormStatus state={state} onRetry={retry} />
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {field('name', input('name'))}
        {field('inn', input('inn', { inputMode: 'numeric' }))}
        {field('phone', input('phone', { inputMode: 'tel', type: 'tel' }))}
        {field('paymentDays', input('paymentDays', { inputMode: 'numeric' }))}
        {field('note', input('note'))}
        {state.kind === 'invalid' && state.error.messageKey && !Object.keys(state.error.fields ?? {}).length && <FieldError messageKey={state.error.messageKey} />}
      </form>
    </Screen>
  );
}
