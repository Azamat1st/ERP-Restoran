import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { getGeneralExpenseShares } from '@/domain/money';
import { localDateIn } from '@/domain/platform';
import type { Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';

/** «Общие по точкам» (M-38): общие расходы месяца по доле выручки точек; сумма долей равна расходу до копейки. */
export async function GeneralShares({ month }: { month?: string }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, locale, settings, locs] = await Promise.all([getTranslations('incomes.screen'), getLocale() as Promise<Locale>, getSettings(), listLocations(ctx, {})]);
  const picked = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : localDateIn(ctx.now, settings.timezone).slice(0, 7);
  const result = await getGeneralExpenseShares(ctx, { month: picked });
  if (!result.ok) return <NoAccess />;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const name = (id: string) => (locs.ok ? locs.data.find((l) => l.id === id)?.name : null) ?? '—';
  const { total, allocated } = result.data;
  return (
    <div className="flex flex-col gap-3" data-testid="expense-shares">
      <form method="get" className="flex items-end gap-2">
        <input type="hidden" name="tab" value="shares" />
        <label className="flex flex-col gap-1 text-small font-semibold text-ink">{t('month')}
          <input type="month" name="month" defaultValue={picked} className="min-h-control rounded-control border border-line-input bg-white px-3 text-input" />
        </label>
        <button type="submit" className="min-h-tap rounded-control bg-black px-4 text-body font-semibold text-white">{t('show')}</button>
      </form>
      <ListCard title={t("sharesTotal")} meta={picked} value={money(total)} />
      {allocated.length === 0 && <p className="text-small text-ink-muted">{t('sharesNone')}</p>}
      {allocated.map((s) => <ListCard key={s.locationId} title={name(s.locationId)} meta={`${t('revenue')}: ${money(s.revenue)}`} value={money(s.share)} />)}
      <p className="text-small text-ink-muted">{t('sharesNote')}</p>
    </div>
  );
}
