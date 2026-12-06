import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { SupplierDebtsView } from '@/domain/payables/debts/types';
import type { Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { KpiCard } from '@/ui/kit/KpiCard';
import { ListCard } from '@/ui/kit/ListCard';
import { Tag } from '@/ui/kit/Tag';

const showDate = (iso: string | null) => (iso ? iso.split('-').reverse().join('.') : '');

/** Долги по поставщикам и накладным (M-45): оплачено, осталось, срок; «просрочено» и «на этой неделе» помечены. Общий для сети, точки и закупщика. */
export async function DebtList({ view, showCredit }: { view: SupplierDebtsView; showCredit: boolean }) {
  const [t, locale, settings] = await Promise.all([getTranslations('debts.ui'), getLocale() as Promise<Locale>, getSettings()]);
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  return (
    <div className="flex flex-col gap-4" data-testid="debt-list">
      <section className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <KpiCard variant="mint" label={t('totalDebt')} value={money(view.totals.debt)} testId="debt-total" />
        <KpiCard label={t('totalWeek')} value={money(view.totals.dueThisWeek)} testId="debt-week" />
        <KpiCard label={t('totalOverdue')} value={money(view.totals.overdue)} testId="debt-overdue" />
      </section>
      {view.suppliers.length === 0 && <p className="text-body text-ink-muted" data-testid="debt-empty">{t('empty')}</p>}
      {view.suppliers.map((s) => (
        <section key={s.supplierId} className="flex flex-col gap-2" data-testid="debt-supplier">
          <h2 className="text-h2">{s.supplierName} · {money(s.debt)}</h2>
          {showCredit && s.credit > 0 && <p className="text-small text-ink-muted">{t('credit', { amount: money(s.credit) })}</p>}
          {s.invoices.map((i) => (
            <ListCard key={i.entryId}
              title={`${t(`kind.${i.kind}`)}${i.invoiceNumber ? ` № ${i.invoiceNumber}` : ''} · ${showDate(i.businessDate)}`}
              meta={[t('line', { amount: money(i.amount), paid: money(i.paid) }), i.dueDate ? t('due', { date: showDate(i.dueDate) }) : t('noDue')].join(' · ')}
              tag={i.overdue ? <Tag tone="bad">{t('overdue')}</Tag> : i.dueThisWeek ? <Tag tone="warn">{t('thisWeek')}</Tag> : undefined}
              value={money(i.remaining)} />
          ))}
        </section>
      ))}
    </div>
  );
}
