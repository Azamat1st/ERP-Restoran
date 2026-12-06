import { getTranslations } from 'next-intl/server';
import { getMoneyDocCard } from '@/domain/money';
import { formatDate } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';

const PRINTABLE = new Set(['cash_pickup', 'cash_handover', 'main_cash_recount', 'main_cash_issue', 'manager_expense']);

/** Каркас карточки денежного документа (таск 06): шапка. Строки, события и печать — таски видов документов. */
export default async function MoneyDocPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, { id }] = await Promise.all([getTranslations(), params]);
  const card = await getMoneyDocCard(ctx, { id });
  if (!card.ok && card.error.code === 'FORBIDDEN') return <NoAccess />;
  return (
    <Screen titleKey="money.refs.title.doc" backHref="/a/money/flow">
      {card.ok ? (
        <div className="flex flex-col gap-2" data-testid="money-doc">
          <ListCard title={`№ ${card.data.number}`} meta={t('money.refs.doc.type')} value={card.data.type} />
          <ListCard title={card.data.status} meta={t('money.refs.doc.status')} />
          <ListCard title={card.data.businessDate ? formatDate(card.data.businessDate) : '—'} meta={t('money.refs.doc.date')} />
          {PRINTABLE.has(card.data.type) && <ListCard title={t('print.button')} meta={`№ ${card.data.number}`} href={`/money/doc/${id}/print`} />}
        </div>
      ) : <p className="text-small text-ink-muted">{t('money.refs.doc.notFound')}</p>}
    </Screen>
  );
}
