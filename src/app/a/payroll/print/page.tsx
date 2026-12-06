import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { defaultPayrollMonth, getPayrollScreen } from '@/domain/payroll';
import { config } from '@/domain/platform';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { PrintSheet } from '@/ui/print/PrintSheet';
import { monthLabel } from '@/ui/payroll/sheet/format';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Печать ведомости A4 (M-81): строки выбранной области, колонка «Подпись» для сотрудника, подписи составившего, проверившего и утвердившего; QR — на экран ведомости. Только полный вид. */
export default async function PayrollPrintPage({ searchParams }: { searchParams: Promise<{ month?: string; place?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const sp = await searchParams;
  const month = sp.month && MONTH.test(sp.month) ? sp.month : await defaultPayrollMonth(ctx.now);
  const result = await getPayrollScreen(ctx, { month, place: sp.place || undefined });
  if (!result.ok || result.data.view !== 'full') return <NoAccess />;
  const [t, tp, settings, locs, localeRaw] = await Promise.all([getTranslations('payroll.sheet'), getTranslations('payroll.sheet.print'), getSettings(), listLocations(ctx, {}), getLocale()]);
  const locale = localeRaw as Locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const names = new Map((locs.ok ? locs.data : []).map((l) => [l.id, l.name]));
  const placeOf = (id: string | null) => (id ? names.get(id) ?? '' : t('office'));
  const rows = result.data.rows.flatMap((r) => (r.view === 'full' ? [{
    employee: `${r.fullName} · ${placeOf(r.locationId)}`, accrued: money(r.accrued), advances: money(r.advances), card: money(r.cardPlanned),
    cash: money(r.cashPart), paid: money(r.paid), toPay: money(r.toPay), sign: '',
  }] : []));
  const tiles = result.data.tiles;
  const footer = tiles.view === 'full' ? { employee: tp('total'), accrued: money(tiles.accrued), advances: money(tiles.advances), paid: money(tiles.paid), toPay: money(tiles.remaining) } : undefined;
  const place = sp.place ? placeOf(sp.place === 'office' ? null : sp.place) : tp('all');
  const col = (key: string, label: string, align?: 'right') => ({ key, label, align });
  return (
    <PrintSheet title={tp('sheetTitle')} numberLabel={monthLabel(month, locale)} dateLabel={formatDateTime(ctx.now, { locale, timeZone: settings.timezone })}
      meta={[{ label: tp('place'), value: place }, { label: tp('period'), value: monthLabel(month, locale) }]}
      table={{ columns: [col('employee', tp('employee')), col('accrued', tp('accrued'), 'right'), col('advances', tp('advances'), 'right'), col('card', tp('card'), 'right'),
        col('cash', tp('cash'), 'right'), col('paid', tp('paid'), 'right'), col('toPay', tp('toPay'), 'right'), col('sign', t('col.sign'))], rows, footer }}
      signatures={[{ label: tp('preparedBy'), name: ctx.actor.fullName }, { label: tp('checkedBy') }, { label: tp('approvedBy') }]}
      qrUrl={`${config.appUrl}/a/payroll?month=${month}${sp.place ? `&place=${sp.place}` : ''}`} backHref={`/a/payroll?month=${month}`} />
  );
}
