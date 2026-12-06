import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { DocumentView } from '@/domain/ledger';
import type { Ctx, Locale } from '@/domain/platform/types';
import { getSale } from '@/domain/sales';
import { formatDate, formatMoney, formatQty } from '@/i18n/format';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { CancelControl } from './CancelControl';

/**
 * Блок отгрузки покупателю (решение 19 части A2B): покупатель, отгружено и принято, цены и сумма при `seesMoney`, долг учредителю и
 * гл. бухгалтеру; «Внести приёмку» точке-источнику, «Исправить» (учредитель, гл. бухгалтер), «Отменить отгрузку» — по правам домена;
 * «Печать» и «Скачать xlsx» накладной — всем, кто видит отгрузку (решение 20). `locked` — месяц закрыт без разрешения.
 */
export async function SaleBlock({ ctx, doc, locked }: { ctx: Ctx; doc: DocumentView; locked: boolean }) {
  if (doc.type !== 'sale') return null;
  const result = await getSale(ctx, { documentId: doc.id });
  if (!result.ok) return null;
  const sale = result.data;
  const [t, tc, locale, settings] = await Promise.all([getTranslations('sales.ui.block'), getTranslations('common'), getLocale() as Promise<Locale>,
    getSettings()]);
  const money = (kopecks: number) => formatMoney(kopecks, { locale, symbol: settings.currencySymbol });
  const qty = (n: number, unit: string) => `${formatQty(n, locale)} ${tc(`unit.${unit}`)}`;
  const accepted = sale.lines.some((l) => l.accepted !== null);

  return (
    <section data-testid="sale-block" className="mt-6 space-y-3 rounded-card border border-line bg-white p-4">
      <p className="text-body"><span className="text-ink-muted">{t('customer')}: </span>{sale.customer.name}</p>
      <p className="text-body text-ink-muted">
        {sale.acceptedOn ? t('acceptedOn', { date: formatDate(sale.acceptedOn) }) : sale.status === 'in_transit' ? t('awaiting') : null}
      </p>
      <ul className="divide-y divide-line">
        {sale.lines.map((l) => (
          <li key={l.productId} className="py-2 text-body">
            <p className="font-medium">{l.productName}</p>
            <p className="text-ink-muted">
              {t('shipped')}: {qty(l.shipped, l.unit)}
              {accepted && l.accepted !== null && <> · {t('accepted')}: {qty(l.accepted, l.unit)}</>}
              {l.sum !== null && <> · {t('sum')}: {money(l.sum)}</>}
            </p>
          </li>
        ))}
      </ul>
      {sale.total !== null && <p className="text-h2 font-semibold">{t('total', { amount: money(sale.total) })}</p>}
      {sale.debt && (
        <p data-testid="sale-debt" className="text-body">
          {sale.debt.amount === 0 ? t('debtNone') : sale.debt.dueDate
            ? t('debtDue', { amount: money(sale.debt.amount), date: formatDate(sale.debt.dueDate) }) : t('debt', { amount: money(sale.debt.amount) })}
        </p>
      )}
      {sale.actions.accept && <Link href={`/l/sale/${sale.id}/accept`} className={`${PRIMARY_BUTTON} w-full`}>{t('accept')}</Link>}
      {sale.actions.correct && !locked && (
        <Link href={`/doc/${sale.id}/correct`} data-testid="sale-correct" className={`${SECONDARY_BUTTON} w-full`}>{t('correct')}</Link>
      )}
      <div className="flex flex-wrap gap-2">
        <Link href={`/doc/${sale.id}/print`} data-testid="sale-print" className={SECONDARY_BUTTON}>{t('print')}</Link>
        {/* файл отдаёт route handler: обычная ссылка, не клиентский переход */}
        <a href={`/doc/${sale.id}/xlsx`} download data-testid="sale-xlsx" className={SECONDARY_BUTTON}>{t('xlsx')}</a>
      </div>
      {sale.actions.cancel && !locked && (
        <CancelControl documentId={sale.id} kind="sale" number={sale.number} typeLabel={tc('docType.sale')} reasonRequired />
      )}
    </section>
  );
}
