import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { listBankAccounts } from '@/domain/money';
import { getFounderOverview, type FounderPayoutRow } from '@/domain/money/founders';
import { CALENDAR_DAYS } from '@/domain/payables';
import type { Ctx } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { KpiCard } from '@/ui/kit/KpiCard';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Tag } from '@/ui/kit/Tag';
import type { Tone } from '@/ui/kit/tone';
import { PayoutButtons } from './PayoutButtons';
import { PayoutForm } from './PayoutForm';
import { profitMonthNow } from './profitMonth';

const STATUS_TONE: Partial<Record<FounderPayoutRow['status'], Tone>> = { done: 'ok', rejected: 'bad', awaiting_approval: 'warn' };

/** Вкладка «Выплаты учредителям» (M-63, M-64): сводка, форма гл. бухгалтера, список выплат с подписями. */
export async function FoundersTab({ ctx }: { ctx: Ctx }) {
  const [t, settings, overview] = await Promise.all([getTranslations('founders.ui'), getSettings(), getFounderOverview(ctx)]);
  if (!overview.ok) return <NoAccess />;
  const o = overview.data;
  const money = (v: number) => formatMoney(v, { locale: ctx.actor.locale, symbol: settings.currencySymbol });
  const accounts = await listBankAccounts(ctx, { activeOnly: true });
  const nameOf = (id: string) => o.founders.find((f) => f.userId === id)?.name ?? '';
  const stepText = (p: FounderPayoutRow) => (p.both ? t('stepBoth', { done: p.stepsDone }) : t('stepOne'));
  return (
    <div className="flex flex-col gap-4" data-testid="founders-tab">
      {can(ctx.actor, 'founder.payout.create') && (
        <PayoutForm founders={o.founders.map((f) => ({ value: f.userId, label: f.name }))} currencySymbol={settings.currencySymbol}
          accounts={accounts.ok ? accounts.data.map((a) => ({ value: a.id, label: `${a.bank} ${a.accountNumber}` })) : []}
          thresholdText={t('threshold', { amount: money(o.founderMin) })} defaultMonth={profitMonthNow(ctx.now, settings.timezone)} />
      )}
      <section className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="founders-summary">
        <KpiCard variant="light" testId="kpi-ytd" label={t('ytd', { year: o.year })} value={money(o.ytd)} />
        <KpiCard variant="light" testId="kpi-takeable" label={o.takeable.shortfall > 0 ? t('shortfall') : t('canTake')} value={money(o.takeable.shortfall > 0 ? o.takeable.shortfall : o.takeable.canTake)} />
        <KpiCard variant="light" testId="kpi-split" label={t('splitDiff')} value={money(o.split.diff)} />
      </section>
      <p className="text-small text-ink-muted" data-testid="split-note">{o.split.behindUserId ? t('behind', { name: nameOf(o.split.behindUserId) }) : t('even')}</p>
      <p className="text-small text-ink-muted" data-testid="takeable-note">{t('takeableNote', { days: CALENDAR_DAYS })}</p>
      <p className="text-small text-ink-muted" data-testid="takeable-formula">
        {t('takeableFormula', { main: money(o.takeable.mainCash), managers: money(o.takeable.managers), accounts: money(o.takeable.accounts), calendar: money(o.takeable.calendar), reserve: money(o.takeable.reserve) })}
      </p>
      <section className="flex flex-col gap-2" data-testid="founders-months">
        <h2 className="text-h2">{t('byMonth')}</h2>
        {o.months.length === 0 && <p className="text-small text-ink-muted">{t('monthsEmpty')}</p>}
        {o.months.map((m) => <ListCard key={m.month} title={m.month} meta={Object.entries(m.byFounder).map(([id, v]) => `${nameOf(id)}: ${money(v)}`).join(' · ')} value={money(m.total)} />)}
      </section>
      <section className="flex flex-col gap-2" data-testid="founders-list">
        <h2 className="text-h2">{t('payouts')}</h2>
        {o.payouts.length === 0 && <p className="text-small text-ink-muted">{t('payoutsEmpty')}</p>}
        {o.payouts.map((p) => (
          <div key={p.id} data-testid={`payout-${p.number}`} data-status={p.status}>
            <ListCard title={`№ ${p.number} · ${p.payee}`} meta={[p.date, p.comment, p.status === 'awaiting_approval' ? stepText(p) : null].filter(Boolean).join(' · ')} value={money(p.amount)}
              tag={<Tag tone={STATUS_TONE[p.status] ?? 'neutral'}>{t(`status.${p.status}`)}</Tag>} />
            {p.canConfirm && <PayoutButtons docId={p.id} number={p.number} />}
          </div>
        ))}
      </section>
    </div>
  );
}
