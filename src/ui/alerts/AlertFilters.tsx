'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Chip } from '@/ui/kit/Chip';
import { FilterSheet } from '@/ui/kit/FilterSheet';
import { INPUT } from '@/ui/kit/tone';

export type AlertFilterValues = { status: string; type: string; location: string; from: string; to: string };
type Option = { value: string; label: string };
type Props = {
  values: AlertFilterValues;
  /** Значение «по умолчанию» поля статуса: оно не считается применённым фильтром. */
  defaultStatus: string;
  statusOptions: Option[];
  typeOptions: Option[];
  locationOptions: Option[];
};

const FIELDS = ['status', 'type', 'location', 'from', 'to'] as const;

/** Адрес без пустых значений и без курсора: фильтры живут в адресе, «Показать ещё» начинается заново. */
function hrefOf(path: string, values: AlertFilterValues, defaultStatus: string): string {
  const params = new URLSearchParams();
  for (const name of FIELDS) {
    const value = values[name];
    if (value && !(name === 'status' && value === defaultStatus)) params.set(name, value);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** Тревоги: «Фильтры (N)» над списком, лист с полями, применённые — чипы. Вид, точка, период и статус — как раньше, только в листе. */
export function AlertFilters({ values, defaultStatus, statusOptions, typeOptions, locationOptions }: Props) {
  const t = useTranslations('alerts.filter');
  const router = useRouter();
  const path = usePathname();
  const [draft, setDraft] = useState<AlertFilterValues>(values);
  const set = (name: keyof AlertFilterValues, value: string) => setDraft((d) => ({ ...d, [name]: value }));
  const go = (next: AlertFilterValues) => router.push(hrefOf(path, next, defaultStatus));

  const labelOf = (options: Option[], value: string) => options.find((o) => o.value === value)?.label ?? value;
  const chips = [
    ...(values.status && values.status !== defaultStatus ? [{ id: 'status', label: labelOf(statusOptions, values.status) }] : []),
    ...(values.type ? [{ id: 'type', label: labelOf(typeOptions, values.type) }] : []),
    ...(values.location ? [{ id: 'location', label: labelOf(locationOptions, values.location) }] : []),
    ...(values.from ? [{ id: 'from', label: `${t('from')} ${values.from}` }] : []),
    ...(values.to ? [{ id: 'to', label: `${t('to')} ${values.to}` }] : []),
  ];
  const reset: AlertFilterValues = { status: defaultStatus, type: '', location: '', from: '', to: '' };
  const select = (name: 'status' | 'type' | 'location', label: string, options: Option[]) => (
    <label className="flex flex-col gap-1 text-body font-semibold text-ink">
      {label}
      <select value={draft[name]} onChange={(e) => set(name, e.target.value)} className={INPUT}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  const date = (name: 'from' | 'to', label: string) => (
    <label className="flex flex-col gap-1 text-body font-semibold text-ink">
      {label}
      <input type="date" value={draft[name]} onChange={(e) => set(name, e.target.value)} className={INPUT} />
    </label>
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      <FilterSheet appliedCount={chips.length} onApply={() => go(draft)} onReset={() => { setDraft(reset); go(reset); }}>
        {select('status', t('status'), statusOptions)}
        {select('type', t('type'), typeOptions)}
        {select('location', t('location'), locationOptions)}
        {date('from', t('from'))}
        {date('to', t('to'))}
      </FilterSheet>
      {chips.map((chip) => <Chip key={chip.id} label={chip.label} onRemove={() => go({ ...values, [chip.id]: chip.id === 'status' ? defaultStatus : '' })} />)}
    </div>
  );
}
