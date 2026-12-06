import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { payrollHomeTile } from '@/domain/payroll';
import type { Ctx, Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { KpiCard } from '@/ui/kit/KpiCard';
import { monthLabel } from '@/ui/payroll/sheet/format';

/**
 * Слот «Зарплатный проект» (M-98) на «Обзоре сети» и главной бухгалтерии: «Осталось выдать … за <месяц>» → `/a/payroll?month=`.
 * Число даёт `payrollHomeTile` — те же строки и итог «Осталось выдать», что на экране ведомости по всем точкам. Не `full` — плитки нет.
 */
export async function PayrollSlot({ ctx }: { ctx: Ctx }) {
  const tile = await payrollHomeTile(ctx);
  if (!tile.ok || !tile.data) return null;
  const [t, settings, localeRaw] = await Promise.all([getTranslations('payroll.sheet'), getSettings(), getLocale()]);
  const locale = localeRaw as Locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  return (
    <section className="flex flex-col gap-2" data-testid="payroll-slot">
      <h2 className="text-h2 font-semibold">{t('home.title')}</h2>
      <KpiCard variant="mint" label={t('home.remaining', { month: monthLabel(tile.data.month, locale) })} value={money(tile.data.remaining)}
        href={`/a/payroll?month=${tile.data.month}`} testId="tile-payroll" aside={tile.data.carryOver > 0 ? <span className="text-small" data-testid="tile-payroll-carry">{t('home.carry', { amount: money(tile.data.carryOver) })}</span> : undefined} />
    </section>
  );
}
