import Link from 'next/link';
import type { Id } from '@/domain/platform/types';
import { SHEET_FILTERS, SHEET_OFFICE } from '@/domain/payroll/sheet/types';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import type { Tr } from './columns';

export type SheetQuery = { month: string; place?: string; filter?: string; ip?: string; employment?: string; q?: string };
type Props = {
  t: Tr; query: SheetQuery; places: readonly { id: Id; name: string }[]; ips: readonly { id: Id; name: string }[];
  /** Только полный вид: «по ИП» и «официально / неофициально». */
  full: boolean;
};

/** Фильтры доски (M-77): месяц, точка, ИП, оформление, «кому выплатить…», поиск. Живут в адресе, форма — обычный GET. */
export function SheetFilters({ t, query, places, ips, full }: Props) {
  const label = 'block space-y-1 text-small font-semibold text-ink-muted';
  return (
    <form method="get" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6" data-testid="sheet-filters">
      <input type="hidden" name="tab" value="sheet" />
      <label className={label}>{t('sheet.filters.month')}<input type="month" name="month" defaultValue={query.month} className={INPUT} /></label>
      <label className={label}>{t('sheet.filters.place')}
        <select name="place" defaultValue={query.place ?? ''} className={INPUT}>
          <option value="">{t('sheet.filters.allPlaces')}</option>
          <option value={SHEET_OFFICE}>{t('sheet.office')}</option>
          {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {full && (
        <label className={label}>{t('sheet.filters.ip')}
          <select name="ip" defaultValue={query.ip ?? ''} className={INPUT}>
            <option value="">{t('sheet.filters.allIps')}</option>
            {ips.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {full && (
        <label className={label}>{t('sheet.filters.employment')}
          <select name="employment" defaultValue={query.employment ?? ''} className={INPUT}>
            <option value="">{t('sheet.filters.anyEmployment')}</option>
            <option value="official">{t('sheet.filters.official')}</option>
            <option value="unofficial">{t('sheet.filters.unofficial')}</option>
          </select>
        </label>
      )}
      <label className={label}>{t('sheet.filters.which')}
        <select name="filter" defaultValue={query.filter ?? ''} className={INPUT}>
          <option value="">{t('sheet.filters.all')}</option>
          {SHEET_FILTERS.map((f) => <option key={f} value={f}>{t(`sheet.filter.${f}`)}</option>)}
        </select>
      </label>
      <label className={label}>{t('sheet.filters.search')}<input type="search" name="q" defaultValue={query.q ?? ''} className={INPUT} placeholder={t('sheet.filters.search')} /></label>
      <div className="flex gap-2 sm:col-span-2 lg:col-span-6">
        <button type="submit" className={SECONDARY_BUTTON}>{t('sheet.filters.show')}</button>
        <Link href={`/a/payroll?tab=sheet&month=${query.month}`} className={SECONDARY_BUTTON}>×</Link>
      </div>
    </form>
  );
}
