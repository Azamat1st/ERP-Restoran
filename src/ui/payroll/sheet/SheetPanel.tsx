import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { listLegalEntities } from '@/domain/money';
import { defaultPayrollMonth, getPayrollScreen } from '@/domain/payroll';
import type { Ctx, Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { NoAccess } from '@/ui/kit/NoAccess';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { AdjustmentForm } from './AdjustmentForm';
import { monthLabel } from './format';
import { SheetFilters } from './SheetFilters';
import { SheetRows } from './SheetRows';
import { SheetTiles } from './SheetTiles';

export type SheetSearch = { month?: string; place?: string; filter?: string; ip?: string; employment?: string; q?: string };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Вкладка «Зарплатная ведомость» (M-77): фильтры, плитки, группы по точкам, выгрузка и печать, корректировки. Всё урезано проекцией роли в домене. */
export async function SheetPanel({ ctx, sp }: { ctx: Ctx; sp: SheetSearch }) {
  const month = sp.month && MONTH.test(sp.month) ? sp.month : await defaultPayrollMonth(ctx.now);
  const filter = (['to_pay', 'has_debt', 'no_accrual', 'awaiting_official'] as const).find((f) => f === sp.filter);
  const employment = sp.employment === 'official' || sp.employment === 'unofficial' ? sp.employment : undefined;
  const [result, t, settings, locs, ips, localeRaw] = await Promise.all([
    getPayrollScreen(ctx, { month, place: sp.place || undefined, filter, search: sp.q || undefined, ip: sp.ip || undefined, employment }),
    getTranslations('payroll'), getSettings(), listLocations(ctx, {}), listLegalEntities(ctx, { activeOnly: true }), getLocale(),
  ]);
  if (!result.ok) return <NoAccess />;
  const screen = result.data;
  const locale = localeRaw as Locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const places = (locs.ok ? locs.data : []).filter((l) => l.isActive).map((l) => ({ id: l.id, name: l.name }));
  const names = new Map(places.map((p) => [p.id, p.name]));
  const query = { month, place: sp.place, filter, ip: sp.ip, employment, q: sp.q };
  const params = new URLSearchParams({ month, ...(sp.place ? { place: sp.place } : {}) });
  const exportParams = new URLSearchParams(params);
  for (const [k, v] of [['filter', filter], ['ip', sp.ip], ['employment', employment], ['q', sp.q]] as const) if (v) exportParams.set(k, v);
  const isManager = ctx.actor.role === 'point_manager';
  const people = [...new Map(screen.rows.map((r) => [r.employeeId, { id: r.employeeId, name: r.fullName }])).values()];
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-h2 font-semibold" data-testid="sheet-heading">{t('sheet.heading', { month: monthLabel(month, locale) })}</h2>
        <p className="text-small text-ink-muted">{t('sheet.hint')}</p>
      </div>
      <SheetFilters t={t} query={query} places={places} ips={ips.ok ? ips.data.map((i) => ({ id: i.id, name: i.name })) : []} full={screen.view === 'full'} />
      <SheetTiles tiles={screen.tiles} t={t} money={money} />
      <div className="flex flex-wrap gap-2">
        <a href={`/a/payroll/export?${exportParams}&format=csv`} className={SECONDARY_BUTTON} data-testid="sheet-export-csv">{t('sheet.export.csv')}</a>
        <a href={`/a/payroll/export?${exportParams}&format=xlsx`} className={SECONDARY_BUTTON} data-testid="sheet-export-xlsx">{t('sheet.export.xlsx')}</a>
        {screen.view === 'full' && <Link href={`/a/payroll/print?${params}`} className={SECONDARY_BUTTON} data-testid="sheet-print">{t('sheet.export.print')}</Link>}
      </div>
      {screen.groups.length === 0 ? <p className="text-body text-ink-muted" data-testid="sheet-empty">{t('sheet.empty')}</p> : (
        <SheetRows groups={screen.groups} view={screen.view === 'official' || screen.view === 'to_pay' ? screen.view : 'full'} month={month} t={t} money={money} locationNames={names}
          actor={screen.view === 'full' ? { canCheck: true, canApprove: ctx.actor.role === 'admin' } : undefined} />
      )}
      {screen.view === 'full' && people.length > 0 && <AdjustmentForm employees={people} month={month} currencySymbol={settings.currencySymbol} isManager={isManager} />}
    </div>
  );
}
