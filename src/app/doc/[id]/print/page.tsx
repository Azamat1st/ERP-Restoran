import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { config } from '@/domain/platform';
import type { Locale } from '@/domain/platform/types';
import { getSale, saleInvoiceColumns, type SaleInvoiceColumn, type SaleLine } from '@/domain/sales';
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { PrintSheet, type PrintColumn } from '@/ui/print/PrintSheet';

const RIGHT: readonly SaleInvoiceColumn[] = ['shipped', 'accepted', 'price', 'sum'];

/** Печать накладной отгрузки покупателю на A4 (решение 20 части A2B): только `sale`, иначе 404; цена и сумма — только при `seesMoney`. */
export default async function SaleInvoicePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const result = await getSale(ctx, { documentId: id });
  if (!result.ok) {
    if (result.error.code === 'FORBIDDEN') return <NoAccess />;
    notFound();
  }
  const sale = result.data;
  const [t, tc, settings, locale] = await Promise.all([getTranslations('sales'), getTranslations('common'), getSettings(), getLocale() as Promise<Locale>]);
  const money = (kopecks: number) => formatMoney(kopecks, { locale, symbol: settings.currencySymbol });
  const qty = (n: number | null) => (n === null ? '' : formatQty(n, locale));
  const cell = (c: SaleInvoiceColumn, l: SaleLine, i: number): string => {
    switch (c) {
      case 'no': return String(i + 1);
      case 'product': return l.productName;
      case 'unit': return tc(`unit.${l.unit}`);
      case 'shipped': return qty(l.shipped);
      case 'accepted': return qty(l.accepted);
      case 'price': return l.price === null ? '' : money(l.price);
      case 'sum': return l.sum === null ? '' : money(l.sum);
    }
  };
  const columns = saleInvoiceColumns(sale.total !== null);
  const printColumns: PrintColumn[] = columns.map((c) => ({ key: c, label: t(`invoice.col.${c}`), align: RIGHT.includes(c) ? 'right' : 'left' }));
  const rows = sale.lines.map((l, i) => Object.fromEntries(columns.map((c) => [c, cell(c, l, i)])));
  const footer = sale.total === null ? undefined : { product: t('invoice.total'), sum: money(sale.total) };
  const customer = sale.customer.inn ? `${sale.customer.name}, ${t('customers.inn', { inn: sale.customer.inn })}` : sale.customer.name;
  const meta = [
    { label: t('invoice.sender'), value: sale.location.name },
    { label: t('invoice.customer'), value: customer },
    ...(sale.acceptedOn ? [{ label: t('invoice.acceptedOn'), value: formatDate(sale.acceptedOn) }] : []),
  ];
  return (
    <PrintSheet title={t('invoice.printTitle')} numberLabel={t('invoice.number', { number: sale.number })}
      dateLabel={formatDateTime(sale.createdAt, { locale, timeZone: settings.timezone })} meta={meta}
      table={{ columns: printColumns, rows, footer }}
      signatures={[{ label: t('invoice.released') }, { label: t('invoice.received') }, { label: t('invoice.carrier'), name: sale.carrierText ?? undefined }]}
      qrUrl={`${config.appUrl}/doc/${sale.id}`} backHref={`/doc/${sale.id}`} />
  );
}
