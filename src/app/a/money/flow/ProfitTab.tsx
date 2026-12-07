import { getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import type { Ctx } from '@/domain/platform/types';
import { getProfitDistribution, type ProfitRow } from '@/domain/reports/founders';
import { formatMoney } from '@/i18n/format';
import { KpiCard } from '@/ui/kit/KpiCard';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Tag } from '@/ui/kit/Tag';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { monthLabel } from '@/ui/payroll/sheet/format';
import { pickProfitMonth } from './profitMonth';
import { SharesSheet } from './SharesSheet';

/** Вкладка «Прибыль» (R51, D15, D16): прибыль сети за месяц по ОПиУ, доля каждого учредителя, выплачено «за этот месяц», осталось;
 * выплаты людям вне долей — отдельными строками. Долей нет — поровну с видимой меткой. Учредитель меняет доли в листе (нынешние учредители,
 * месяц — не раньше следующего за последним оплаченным); гл. бухгалтер видит доли без кнопки. */
export async function ProfitTab({ ctx, month }: { ctx: Ctx; month: string | null }) {
  const [t, settings] = await Promise.all([getTranslations('founders.ui'), getSettings()]);
  const picked = pickProfitMonth(month, ctx.now, settings.timezone);
  const result = await getProfitDistribution(ctx, { month: picked });
  if (!result.ok) return <NoAccess />;
  const d = result.data;
  const locale = ctx.actor.locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const pct = (v: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v);
  // «Переплата» — только выплачено больше положительной доли; убыток без выплат — 0 с меткой «Убыток».
  const leftTag = (r: ProfitRow) => (r.left < 0 ? <Tag tone="warn">{t('profit.overpaid')}</Tag>
    : r.share < 0 ? <Tag tone="warn">{t('profit.loss')}</Tag> : <Tag tone={r.left === 0 ? 'ok' : 'transit'}>{t('profit.left')}</Tag>);
  return (
    <div className="flex flex-col gap-4" data-testid="profit-tab">
      <form method="get" action="/a/money/flow" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="tab" value="profit" />
        <label className="flex flex-col gap-1 text-small font-semibold text-ink">{t('profit.month')}
          <input type="month" name="month" defaultValue={picked} className={INPUT} data-testid="profit-month" />
        </label>
        <button type="submit" className={PRIMARY_BUTTON}>{t('profit.show')}</button>
      </form>
      <KpiCard variant="light" testId="kpi-profit" label={t('profit.total')} value={money(d.profit)} />
      <p className="text-small text-ink-muted" data-testid="profit-note">{t('profit.totalNote')}</p>
      <p className="text-small text-ink-muted" data-testid="shares-note">
        {d.sharesDefault ? t('profit.sharesDefault') : t('profit.sharesFrom', { month: monthLabel(d.sharesFrom ?? picked, locale) })}
      </p>
      {can(ctx.actor, 'founder.shares.manage') && d.sharesEdit.founders.length > 0 && (
        <SharesSheet founders={d.sharesEdit.founders} defaultMonth={d.sharesEdit.fromMonth} />
      )}
      <section className="flex flex-col gap-2" data-testid="profit-rows">
        {d.rows.length === 0 && <p className="text-small text-ink-muted">{t('profit.noFounders')}</p>}
        {d.rows.map((r) => (
          <div key={r.userId} data-testid={`profit-row-${r.name}`}>
            <ListCard title={r.name} meta={t('profit.rowMeta', { pct: pct(r.pct), share: money(r.share), paid: money(r.paid) })}
              value={money(Math.abs(r.left))} tag={leftTag(r)} />
          </div>
        ))}
        {d.outsideRows.map((r) => (
          <div key={r.userId} data-testid={`profit-outside-${r.name}`}>
            <ListCard title={r.name} meta={t('profit.outsideMeta', { paid: money(r.paid) })} value={money(r.paid)} tag={<Tag tone="warn">{t('profit.outside')}</Tag>} />
          </div>
        ))}
      </section>
    </div>
  );
}
