'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { INPUT } from '@/ui/kit/tone';

type Option = { value: string; label: string };
const BASE = '/a/money/flow?tab=planned';

/** Фильтр точки над плановыми платежами (R49): выбор пишется в адрес `?tab=planned&location=<id>`; «Все платежи» — без точки. */
export function PlannedLocationFilter({ points, value }: { points: Option[]; value: string }) {
  const t = useTranslations('founders.ui');
  const router = useRouter();
  return (
    <div>
      <label htmlFor="pl-filter" className="mb-1 block text-body font-semibold text-ink">{t('filterLocation')}</label>
      <select id="pl-filter" className={INPUT} value={value} data-testid="planned-filter"
        onChange={(e) => router.push(e.target.value ? `${BASE}&location=${e.target.value}` : BASE)}>
        <option value="">{t('allPayments')}</option>
        {points.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}
