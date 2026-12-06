import { getLocale, getTranslations } from 'next-intl/server';
import { getDailyReport } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import { config } from '@/domain/platform';
import { formatDate, formatDateTime, formatMoney } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { PrintSheet } from '@/ui/print/PrintSheet';

const TOTAL_KEYS = ['revenue', 'cash', 'card', 'delivery', 'refunds', 'commission', 'expensesCash', 'expensesDebt', 'advances'] as const;

/** Печать отчёта дня на A4 (ru/uz) для подписи: итоги, смены с пересчётами и разницей; QR ведёт на карточку. Печать совпадает с экраном. */
export default async function DailyReportPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const card = await getDailyReport(ctx, { id });
  if (!card.ok) return <NoAccess />;
  const r = card.data;
  const [t, tc, localeRaw, settings] = await Promise.all([getTranslations('cashctl.print'), getTranslations('cash.card'), getLocale(), getSettings()]);
  const locale = resolveLocale(localeRaw);
  const money = (v: number | null) => (v === null ? '—' : formatMoney(v, { locale, symbol: settings.currencySymbol }));
  const submitted = r.shifts.flatMap((s) => (s.submittedAt ? [new Date(s.submittedAt)] : []));
  const last = submitted.length > 0 ? submitted.reduce((a, b) => (a > b ? a : b)) : null;
  const meta = [{ label: t('point'), value: r.locationName }, { label: t('date'), value: formatDate(r.businessDate) }, { label: t('status'), value: tc(`status.${r.status}`) },
    ...(last ? [{ label: t('submittedAt'), value: formatDateTime(last, { locale, timeZone: settings.timezone }) }] : []), ...(r.preliminary ? [{ label: t('note'), value: tc('preliminary') }] : [])];
  const rows = [
    ...TOTAL_KEYS.map((k) => ({ item: tc(`totals.${k}`), amount: money(r.totals[k]) })),
    ...r.shifts.filter((s) => s.status === 'submitted').flatMap((s) => [
      { item: `${tc(`shiftKind.${s.kind}`)}: ${tc('closingCount')}`, amount: money(s.closingCount) },
      { item: `${tc(`shiftKind.${s.kind}`)}: ${tc('expected')}`, amount: money(s.expected) },
      { item: `${tc(`shiftKind.${s.kind}`)}: ${tc('diff')}`, amount: money(s.diff) },
    ]),
  ];
  return (
    <PrintSheet title={t('title')} numberLabel={t('number', { point: r.locationName, date: formatDate(r.businessDate) })} dateLabel={formatDate(r.businessDate)} meta={meta}
      table={{ columns: [{ key: 'item', label: t('colItem') }, { key: 'amount', label: t('colAmount'), align: 'right' }], rows }}
      signatures={[{ label: t('handedOver') }, { label: t('accepted') }]} qrUrl={`${config.appUrl}/money/report/${r.id}`} backHref={`/money/report/${r.id}`} />
  );
}
