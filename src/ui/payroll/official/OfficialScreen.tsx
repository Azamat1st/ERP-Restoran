import { getLocale, getTranslations } from 'next-intl/server';
import { getOfficialMonth, getPayrollScreen } from '@/domain/payroll';
import type { Ctx, Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { getSettings } from '@/domain/catalog';
import { DataTable } from '@/ui/table/DataTable';
import { OfficialUploadForm } from './UploadForm';

export const OFFICIAL_TABS = ['sheet', 'upload', 'register', 'taxes'] as const;
export type OfficialTab = (typeof OFFICIAL_TABS)[number];
export const parseOfficialTab = (v: string | undefined): OfficialTab => (OFFICIAL_TABS as readonly string[]).includes(v ?? '') ? (v as OfficialTab) : 'sheet';

type Props = { ctx: Ctx; tab: OfficialTab; month: string };

/** «Налоги»: начислено по 1С против уплаченного со счёта, остаток нарастающим итогом (R52) — все месяцы, новые сверху; область — в отчёте. */
async function TaxesTab() {
  const t = await getTranslations('payroll.official');
  return (
    <div className="space-y-3">
      <p className="text-body text-ink-muted" data-testid="official-taxes-hint">{t('taxes.hint')}</p>
      <DataTable reportId="payroll_taxes" />
    </div>
  );
}

/** «Зарплата — официальная часть» бухгалтера по ИП (M-79, M-100, R52): ведомость по официальным, загрузка файла 1С, реестр выплат, налоги. Наличной части в ответах домена нет. */
export async function OfficialBody({ ctx, tab, month }: Props) {
  if (tab === 'taxes') return <TaxesTab />;
  const [t, locale, settings] = await Promise.all([getTranslations('payroll.official'), getLocale() as Promise<Locale>, getSettings()]);
  const [sheet, overview] = await Promise.all([getPayrollScreen(ctx, { month }), getOfficialMonth(ctx, { month })]);
  if (!sheet.ok || !overview.ok) return <p className="text-body text-red-text">{t('noAccess')}</p>;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  if (tab === 'upload') {
    const rows = sheet.data.rows.filter((r) => r.view === 'official');
    return <OfficialUploadForm locale={locale} symbol={settings.currencySymbol} legalEntities={overview.data.legalEntities} month={month} employees={rows.map((r) => ({ id: r.employeeId, name: r.fullName }))} unmatched={overview.data.unmatchedRows} />;
  }
  if (tab === 'register') {
    return (
      <div className="space-y-3">
        {overview.data.unmatched > 0 && <p className="text-body text-ink-muted" data-testid="official-unmatched-count">{t('register.unmatched', { count: overview.data.unmatched })}</p>}
        <DataTable reportId="official_pay_register" initialFilters={{ month }} />
      </div>
    );
  }
  const rows = sheet.data.rows.flatMap((r) => (r.view === 'official' ? [r] : []));
  if (rows.length === 0) return <p className="text-body text-ink-muted" data-testid="official-empty">{t('sheet.empty')}</p>;
  return (
    <ul className="space-y-3" data-testid="official-sheet">
      {rows.map((r) => (
        <li key={r.employeeId} className="space-y-1 rounded-card bg-white p-4">
          <p className="text-body font-semibold">{r.fullName}</p>
          <p className="text-small text-ink-muted">{t('sheet.worked', { days: r.workedDays, norm: r.normDays })}</p>
          <p className="text-body">{t('sheet.card')}: <span data-testid="official-card">{money(r.cardPlanned)}</span></p>
          <p className="text-small text-ink-muted">{t('sheet.advancesCard')}: {money(r.advancesCard)}</p>
        </li>
      ))}
    </ul>
  );
}
