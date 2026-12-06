import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getCustomer } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { ActionRow } from '@/ui/kit/ActionRow';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { Tag } from '@/ui/kit/Tag';
import { ActiveToggle } from '../ActiveToggle';
import { DebtBlock } from './DebtBlock';

/** Карточка покупателя: реквизиты, «Изменить», долг (позиции, история, «Поправка долга» учредителю), «Цены», «Отключить». */
export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, res] = await Promise.all([getTranslations('sales.customers'), getCustomer(ctx, { id: (await params).id })]);
  if (!res.ok) return res.error.code === 'FORBIDDEN' ? <NoAccess /> : notFound();
  const c = res.data;
  return (
    <Screen backHref="/a/customers" primaryAction={{ labelKey: 'sales.customers.edit', href: `/a/customers/${c.id}/edit` }}>
      <div className="flex flex-col gap-3">
        <section aria-label={t('requisites')} className="space-y-1 rounded-card bg-white p-4 text-ink">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-h2 font-semibold">{c.name}</h2>
            {!c.isActive && <Tag>{t('inactive')}</Tag>}
          </div>
          <p className="text-body">{c.inn ? t('inn', { inn: c.inn }) : t('noInn')}</p>
          {c.phone && <p className="text-body">{c.phone}</p>}
          <p className="text-body">{t('paymentDays', { days: c.paymentDays })}</p>
          {c.note && <p className="text-small text-ink-muted">{c.note}</p>}
        </section>
        <DebtBlock ctx={ctx} customerId={c.id} />
        <ActionRow label={t('prices')} icon="receipt" href={`/a/customers/${c.id}/prices`} />
        <ActiveToggle id={c.id} isActive={c.isActive} />
      </div>
    </Screen>
  );
}
