import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { listCustomerDebtTotals, listCustomers } from '@/domain/sales';
import { formatMoney } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';

const NEW_HREF = '/a/customers/new';

/** «Покупатели» (R18, R21): кому сеть отгружает товар, долг и просрочено (`customerDebtsSql`); гл. бухгалтер и учредитель. */
export default async function CustomersPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, td, list, totals, settings, locale] = await Promise.all([getTranslations('sales.customers'), getTranslations('sales.debt'), listCustomers(ctx),
    listCustomerDebtTotals(ctx), getSettings(), getLocale() as Promise<Locale>]);
  if (!list.ok) return <NoAccess />;
  const money = (kopecks: number) => formatMoney(kopecks, { locale, symbol: settings.currencySymbol });
  const debtOf = new Map((totals.ok ? totals.data : []).map((d) => [d.customerId, d]));
  const debtLine = (id: string): string => {
    const d = debtOf.get(id);
    if (!d || d.balance === 0) return '';
    return ` · ${d.balance < 0 ? td('advance', { amount: money(-d.balance) }) : td('listBalance', { amount: money(d.balance) })}`;
  };
  const tagsOf = (isActive: boolean, overdue: number) => (isActive && overdue <= 0 ? undefined : (
    <span className="flex flex-wrap gap-1">
      {overdue > 0 && <Tag tone="bad">{td('listOverdue', { amount: money(overdue) })}</Tag>}
      {!isActive && <Tag>{t('inactive')}</Tag>}
    </span>
  ));
  return (
    <Screen primaryAction={{ labelKey: 'sales.customers.add', href: NEW_HREF }}>
      {list.data.length === 0 ? (
        <EmptyState titleKey="sales.customers.empty" actionHref={NEW_HREF} actionLabelKey="sales.customers.add" />
      ) : (
        <div className="flex flex-col gap-2" data-testid="customers-list">
          {list.data.map((c) => (
            <ListCard key={c.id} href={`/a/customers/${c.id}`} title={c.name}
              meta={`${c.inn ? t('inn', { inn: c.inn }) : t('noInn')} · ${t('paymentDays', { days: c.paymentDays })}${debtLine(c.id)}`}
              tag={tagsOf(c.isActive, debtOf.get(c.id)?.overdue ?? 0)} />
          ))}
        </div>
      )}
    </Screen>
  );
}
