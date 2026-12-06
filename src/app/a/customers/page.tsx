import { getTranslations } from 'next-intl/server';
import { listCustomers } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';

const NEW_HREF = '/a/customers/new';

/** «Покупатели» (R18): кому сеть отгружает товар; гл. бухгалтер и учредитель. Долг по покупателю добавит таск 09. */
export default async function CustomersPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, list] = await Promise.all([getTranslations('sales.customers'), listCustomers(ctx)]);
  if (!list.ok) return <NoAccess />;
  return (
    <Screen primaryAction={{ labelKey: 'sales.customers.add', href: NEW_HREF }}>
      {list.data.length === 0 ? (
        <EmptyState titleKey="sales.customers.empty" actionHref={NEW_HREF} actionLabelKey="sales.customers.add" />
      ) : (
        <div className="flex flex-col gap-2" data-testid="customers-list">
          {list.data.map((c) => (
            <ListCard key={c.id} href={`/a/customers/${c.id}`} title={c.name}
              meta={`${c.inn ? t('inn', { inn: c.inn }) : t('noInn')} · ${t('paymentDays', { days: c.paymentDays })}`}
              tag={c.isActive ? undefined : <Tag>{t('inactive')}</Tag>} />
          ))}
        </div>
      )}
    </Screen>
  );
}
