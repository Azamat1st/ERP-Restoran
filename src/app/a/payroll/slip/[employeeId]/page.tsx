import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { defaultPayrollMonth, getPayslip } from '@/domain/payroll';
import { config } from '@/domain/platform';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { monthLabel } from '@/ui/payroll/sheet/format';
import { PrintSheet } from '@/ui/print/PrintSheet';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Расчётный листок A4 (M-81): начислено с премиями и штрафами, авансы, на карту, наличными, долг и «к выдаче»; подписи сотрудника и бухгалтера, QR — на ведомость. */
export default async function PayslipPrintPage({ params, searchParams }: { params: Promise<{ employeeId: string }>; searchParams: Promise<{ month?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [{ employeeId }, sp] = await Promise.all([params, searchParams]);
  const month = sp.month && MONTH.test(sp.month) ? sp.month : await defaultPayrollMonth(ctx.now);
  const result = await getPayslip(ctx, { employeeId, month });
  if (!result.ok) return <NoAccess />;
  const r = result.data;
  const [t, tp, tk, settings, localeRaw] = await Promise.all([getTranslations('payroll.sheet'), getTranslations('payroll.sheet.print'), getTranslations('payroll.sheet.adjKind'), getSettings(), getLocale()]);
  const locale = localeRaw as Locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const line = (label: string, value: string) => ({ item: label, amount: value });
  const rows = [
    line(tp('accrued'), money(r.accrued)),
    ...r.adjustments.map((a) => line(`${tk(a.kind)} · ${a.reason}`, money(a.amount))),
    line(tp('advances'), money(r.advances)), line(tp('card'), money(r.cardPlanned)), line(tp('cash'), money(r.cashPart)), line(tp('paid'), money(r.paid)),
    line(tp('debtStart'), money(r.debtStart)), line(tp('offset'), money(r.offset)), line(tp('carry'), money(r.carry)),
  ];
  return (
    <PrintSheet title={tp('slipTitle')} numberLabel={monthLabel(month, locale)} dateLabel={formatDateTime(ctx.now, { locale, timeZone: settings.timezone })}
      meta={[{ label: tp('employee'), value: r.fullName }, { label: tp('position'), value: r.position }, { label: tp('worked'), value: t('row.worked', { worked: r.workedDays, norm: r.normDays }) }]}
      table={{ columns: [{ key: 'item', label: tp('slipTitle') }, { key: 'amount', label: tp('total'), align: 'right' }], rows, footer: { item: tp('toPay'), amount: money(r.toPay) } }}
      signatures={[{ label: tp('employee'), name: r.fullName }, { label: tp('accountant'), name: ctx.actor.fullName }]}
      qrUrl={`${config.appUrl}/a/payroll?month=${month}`} backHref={`/a/payroll?month=${month}`} />
  );
}
