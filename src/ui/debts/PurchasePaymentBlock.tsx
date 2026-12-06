import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { DocumentView } from '@/domain/ledger';
import { getPurchasePayment } from '@/domain/payables';
import type { Ctx, Locale } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { Tag } from '@/ui/kit/Tag';
import { DueDateControl } from './DueDateControl';

/**
 * Блок «Оплата» карточки закупки (R36, R37): итог, оплачено, остаток, срок оплаты и «Требуется сверка» (В8).
 * Кто видит и кому «Изменить срок» — решает домен (`getPurchasePayment`): автор, учредитель и гл. бухгалтер; остальным блока нет.
 * Способ не задан (старые закупки) — блока нет; сбой чтения — строка «Не удалось загрузить».
 */
export async function PurchasePaymentBlock({ ctx, doc }: { ctx: Ctx; doc: DocumentView }) {
  if (doc.type !== 'purchase') return null;
  const r = await getPurchasePayment(ctx, { documentId: doc.id });
  if (!r.ok && r.error.code === 'FORBIDDEN') return null;
  const p = r.ok ? r.data : undefined; // null — способ не задан, undefined — сбой чтения
  if (p === null) return null;
  const [t, locale, settings] = await Promise.all([getTranslations('debts.ui.payment'), getLocale() as Promise<Locale>, getSettings()]);
  if (!p) {
    return (
      <section className="mt-5 space-y-2" data-testid="purchase-payment">
        <h2 className="text-h2">{t('title')}</h2>
        <p className="text-body text-ink-muted">{t('loadFailed')}</p>
      </section>
    );
  }
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const rows: Array<[string, string]> = [
    [t('method'), t(`methodValue.${p.method}`)],
    [t('total'), money(p.total)],
    [t('paid'), money(p.paid)],
    [t('remaining'), money(p.remaining)],
  ];
  if (p.method === 'debt') rows.push([t('due'), p.dueDate ? formatDate(p.dueDate) : t('noDue')]);
  return (
    <section className="mt-5 space-y-3" data-testid="purchase-payment">
      <h2 className="flex flex-wrap items-center gap-2 text-h2">
        {t('title')}
        {p.needsReconcile && <Tag tone="warn">{t('needsReconcile')}</Tag>}
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-card bg-white p-4 text-body">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-ink-muted">{label}</dt>
            <dd className="min-w-0 text-right font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {p.canChangeDue && p.invoiceEntryId && (
        <DueDateControl invoiceEntryId={p.invoiceEntryId} invoiceDate={p.invoiceDate ?? undefined} dueDate={p.dueDate} variant="button" />
      )}
    </section>
  );
}
