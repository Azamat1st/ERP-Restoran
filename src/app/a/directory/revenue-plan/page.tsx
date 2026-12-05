import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { listRevenuePlans } from '@/domain/money';
import { EntityForm } from '@/ui/identity/EntityForm';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { savePlanAction } from '../../money/actions';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** «План выручки» (учредитель): сумма на месяц по каждой точке; месяц — в адресе `?month=ГГГГ-ММ` (по умолчанию текущий). */
export default async function RevenuePlanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await currentCtx();
  if (!ctx || !can(ctx.actor, 'money.refs.manage')) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const month = typeof sp.month === 'string' && MONTH_RE.test(sp.month) ? sp.month : ctx.now.toISOString().slice(0, 7);
  const [locs, plans] = await Promise.all([listLocations(ctx, { activeOnly: true }), listRevenuePlans(ctx, { month })]);
  const amountOf = (locationId: string) => plans.ok ? plans.data.find((p) => p.locationId === locationId)?.amount : undefined;
  return (
    <Screen titleKey="money.refs.title.revenuePlan">
      <div className="space-y-4">
        <form method="get" className="flex items-end gap-2">
          <label className="flex flex-col gap-1 text-small">{t('money.refs.plan.month')}
            <input name="month" defaultValue={month} className="h-control rounded-control border border-line-input px-3" /></label>
          <button type="submit" className="h-control rounded-pill border border-line px-4">{t('money.refs.plan.show')}</button>
        </form>
        {(locs.ok ? locs.data : []).filter((l) => l.type !== 'warehouse' && l.type !== 'cex').map((l) => (
          <section key={l.id} className="space-y-2 rounded-card bg-white p-4"><h2 className="text-body font-semibold">{l.name}</h2>
            <EntityForm submitLabelKey="common.action.save" action={savePlanAction.bind(null, l.id, month)}
              fields={[{ name: 'amount', labelKey: 'money.refs.f.amount', kind: 'decimal' }]}
              initial={{ amount: amountOf(l.id) === undefined ? '' : String((amountOf(l.id) as number) / 100) }} />
          </section>
        ))}
      </div>
    </Screen>
  );
}
