import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { getTransferAct, type TransferAct } from '@/domain/cash';
import { config } from '@/domain/platform';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { PrintSheet, type PrintSignature } from '@/ui/print/PrintSheet';

type T = Awaited<ReturnType<typeof getTranslations>>;

/** Подписи под актом по виду документа: кто отдал, кто принял, кто пересчитал, кто утвердил. */
function signaturesOf(act: TransferAct, t: T): PrintSignature[] {
  // зарплатный аванс: подпись сотрудника на форме заменяет PIN (M-102, как M-15)
  if (act.flow === 'salary_advance') return [{ label: t('issuer'), name: act.authorName }, { label: t('employeeSign'), name: act.employeeName ?? undefined }, { label: t('approver') }];
  switch (act.type) {
    case 'cash_handover': return [{ label: t('sender'), name: act.authorName }, { label: t('receiver') }];
    case 'cash_pickup': return [{ label: t('sender'), name: act.authorName }, { label: t('receiver') }];
    case 'main_cash_recount': return [{ label: t('counter'), name: act.authorName }, { label: t('witness') }];
    default: return [{ label: t('sender') }, { label: t('receiver'), name: act.counterpartName ?? undefined }, { label: t('approver') }];
  }
}

/** Печать акта приёма, снятия, пересчёта или выдачи (A4, ru/uz): QR ведёт на карточку документа. Книга и разница — только тем, кому их видно. */
export default async function TransferActPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const result = await getTransferAct(ctx, { docId: id });
  if (!result.ok) return <NoAccess />;
  const act = result.data;
  const [t, tt, settings, localeRaw] = await Promise.all([getTranslations('transfers.act'), getTranslations('transfers'), getSettings(), getLocale()]);
  const locale = localeRaw as Locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const at = (d: Date) => formatDateTime(d, { locale, timeZone: settings.timezone });
  const meta: { label: string; value: string }[] = [];
  if (act.locationName) meta.push({ label: t('point'), value: act.locationName });
  meta.push({ label: t('from'), value: act.authorName });
  if (act.counterpartName) meta.push({ label: t('to'), value: act.counterpartName });
  if (act.employeeName) meta.push({ label: t('employee'), value: act.employeeName });
  if (act.payrollMonth) meta.push({ label: t('payrollMonth'), value: act.payrollMonth });
  meta.push({ label: t('status'), value: tt(`status.${act.status}`) });
  if (act.reason) meta.push({ label: t('purpose'), value: act.reason });
  if (act.countedBySender !== null) meta.push({ label: t('countedBySender'), value: money(act.countedBySender) });
  if (act.leftForChange) meta.push({ label: tt('ui.leftForChange'), value: money(act.leftForChange) }, { label: t('picked'), value: money(act.amount) });
  if (act.countedByReceiver !== null) meta.push({ label: t('countedByReceiver'), value: money(act.countedByReceiver) });
  if (act.expectedBook !== null) meta.push({ label: t('book'), value: money(act.expectedBook) });
  if (act.diff !== null) meta.push({ label: t('diff'), value: money(act.diff) });
  if (act.shortageAmount) meta.push({ label: t('shortage'), value: money(act.shortageAmount) });
  const total = act.countedBySender ?? act.amount;
  const table = act.perLocation.length > 0 ? {
    columns: [{ key: 'point', label: t('colPoint') }, { key: 'amount', label: t('colAmount'), align: 'right' as const }],
    rows: act.perLocation.map((p) => ({ point: p.name, amount: money(p.amount) })),
    footer: { point: t('total'), amount: money(total) },
  } : undefined;
  return (
    <PrintSheet title={act.flow === 'salary_advance' ? t('advanceTitle') : tt(`docType.${act.type}`)} numberLabel={t('number', { number: act.number })} dateLabel={at(act.confirmedAt ?? act.createdAt)}
      meta={[...meta, ...(act.period ? [{ label: t('locations'), value: t('period', { from: act.period.from ? at(new Date(act.period.from)) : t('periodStart'), to: act.period.to ? at(new Date(act.period.to)) : '—' }) }] : [])]}
      table={table} signatures={signaturesOf(act, t)} qrUrl={`${config.appUrl}/money/doc/${act.docId}`} backHref="/" />
  );
}
