'use client';

import { useTranslations } from 'next-intl';
import { EntityForm, type FormField, type FormValues } from '@/ui/identity/EntityForm';
import { createRequestAction } from './actions';

type Option = { value: string; label: string };

/** Новая заявка на оплату: кому, сумма, ИП, точка, за что, срок. Накладные поставщика подставляют сумму на экране «Долги» — здесь сумма вводится вручную. */
export function CreateRequestForm({ entities, locations, suppliers, lockedLocationId }: { entities: Option[]; locations: Option[]; suppliers: Option[]; lockedLocationId?: string | null }) {
  const t = useTranslations('payRequests');
  const none = { value: '', label: '—' };
  const fields: FormField[] = [
    { name: 'supplierId', labelKey: 'payRequests.f.supplier', kind: 'select', options: [none, ...suppliers] },
    { name: 'payeeName', labelKey: 'payRequests.f.payee', kind: 'text' },
    { name: 'amount', labelKey: 'payRequests.f.amount', kind: 'decimal' },
    { name: 'legalEntityId', labelKey: 'payRequests.f.entity', kind: 'select', options: entities },
    ...(lockedLocationId ? [] : [{ name: 'locationId', labelKey: 'payRequests.f.location', kind: 'select' as const, options: [none, ...locations] }]),
    { name: 'purpose', labelKey: 'payRequests.f.purpose', kind: 'text' },
    { name: 'dueDate', labelKey: 'payRequests.f.dueDate', kind: 'date' },
  ];
  const action = async (v: FormValues, idempotencyKey: string) => createRequestAction({ idempotencyKey, supplierId: (v.supplierId as string) || null, payeeName: (v.payeeName as string) || undefined,
    amount: Math.round(Number(String(v.amount).replace(',', '.')) * 100), legalEntityId: v.legalEntityId as string, locationId: lockedLocationId ?? ((v.locationId as string) || null),
    purpose: v.purpose as string, dueDate: v.dueDate as string });
  return (
    <div className="rounded-card bg-white p-4" data-testid="request-form">
      <h2 className="mb-3 text-h2">{t('new')}</h2>
      <EntityForm submitLabelKey="payRequests.create" action={action} fields={fields} />
    </div>
  );
}
