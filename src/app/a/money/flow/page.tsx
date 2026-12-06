import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { getSettings } from '@/domain/catalog';
import { getWhereMoney, listBankAccounts } from '@/domain/money';
import { getPaymentCalendar } from '@/domain/payables';
import { PaymentCalendar } from '@/ui/payRequests/PaymentCalendar';
import { formatMoney } from '@/i18n/format';
import { EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { currentCtx } from '@/ui/identity/server';
import { ListCard } from '@/ui/kit/ListCard';
import { Screen } from '@/ui/kit/Screen';
import { saveOpeningAction } from '../actions';
import { FoundersTab } from './FoundersTab';
import { PlannedCalendarBlock } from './PlannedCalendarBlock';
import { PlannedTab } from './PlannedTab';
import { ProfitTab } from './ProfitTab';

/** «Движение денег»: «Где деньги», календарь, выплаты учредителям, прибыль за месяц (R51), плановые платежи, начальные остатки. */
export default async function FlowPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const tab = sp.tab === 'opening' ? 'opening' : sp.tab === 'calendar' ? 'calendar' : sp.tab === 'payouts' ? 'payouts' : sp.tab === 'profit' ? 'profit' : sp.tab === 'planned' ? 'planned' : 'where';
  const seesFounders = can(ctx.actor, 'founder.payout.create');
  const seesPlanned = can(ctx.actor, 'debts.pay');
  const [where, settings] = await Promise.all([getWhereMoney(ctx, {}), getSettings()]);
  const symbol = settings.currencySymbol;
  const tabs = [
    { id: 'where', label: t('money.refs.tab.where'), href: '/a/money/flow?tab=where' },
    { id: 'calendar', label: t('payRequests.tab.calendar'), href: '/a/money/flow?tab=calendar' },
    ...(seesFounders ? [{ id: 'payouts', label: t('founders.ui.tab.payouts'), href: '/a/money/flow?tab=payouts' }] : []),
    ...(seesFounders ? [{ id: 'profit', label: t('founders.ui.tab.profit'), href: '/a/money/flow?tab=profit' }] : []),
    ...(seesPlanned ? [{ id: 'planned', label: t('founders.ui.tab.planned'), href: '/a/money/flow?tab=planned' }] : []),
    { id: 'opening', label: t('money.refs.tab.opening'), href: '/a/money/flow?tab=opening' },
  ];
  const calendar = tab === 'calendar' ? await getPaymentCalendar(ctx) : null;
  const groups = where.ok ? where.data.groups : [];
  let form: React.ReactNode = null;
  if (tab === 'opening' && can(ctx.actor, 'money.articles.manage')) {
    const [locs, accounts] = await Promise.all([listLocations(ctx, { activeOnly: true }), listBankAccounts(ctx, { activeOnly: true })]);
    const places = [
      { value: 'main_cash', label: t('money.refs.opt.mainCash') },
      ...(locs.ok ? locs.data.map((l) => ({ value: `point_till:${l.id}`, label: `${t('money.refs.opt.pointTill')}: ${l.name}` })) : []),
      ...(accounts.ok ? accounts.data.map((a) => ({ value: `bank_account:${a.id}:${a.legalEntityId}`, label: `${t('money.refs.opt.bankAccount')}: ${a.bank} ${a.accountNumber}` })) : []),
    ];
    const fields: FormField[] = [
      { name: 'place', labelKey: 'money.refs.f.place', kind: 'select', options: places },
      { name: 'amount', labelKey: 'money.refs.f.amount', kind: 'decimal' },
    ];
    form = <div className="rounded-card bg-white p-4"><h2 className="mb-3 text-h2">{t('money.refs.block.openingNew')}</h2>
      <EntityForm submitLabelKey="common.action.save" action={saveOpeningAction} fields={fields} /></div>;
  }
  return (
    <Screen titleKey="money.refs.title.flow" tabs={{ items: tabs, activeId: tab }}>
      <div className="space-y-4">
        {form}
        {calendar?.ok && <PaymentCalendar calendar={calendar.data} />}
        {tab === 'calendar' && seesPlanned && <PlannedCalendarBlock ctx={ctx} />}
        {tab === 'payouts' && seesFounders && <FoundersTab ctx={ctx} />}
        {tab === 'profit' && seesFounders && <ProfitTab ctx={ctx} month={typeof sp.month === 'string' ? sp.month : null} />}
        {tab === 'planned' && seesPlanned && <PlannedTab ctx={ctx} location={typeof sp.location === 'string' ? sp.location : null} days={typeof sp.days === 'string' ? sp.days : null} />}
        {tab !== 'where' ? null : groups.length === 0 ? <p className="text-small text-ink-muted">{t('money.refs.where.empty')}</p> : (
          <div className="flex flex-col gap-2" data-testid="where-money">
            {groups.map((g) => <ListCard key={g.kind} title={t(`money.refs.placeKind.${g.kind}`)} meta={`${g.places.length}`} value={formatMoney(g.total, { locale: ctx.actor.locale, symbol })} />)}
          </div>
        )}
      </div>
    </Screen>
  );
}
