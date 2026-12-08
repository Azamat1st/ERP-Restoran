import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { Ctx, Locale } from '@/domain/platform/types';
import { getFoundersDashboard, type FoundersDashboard } from '@/domain/reports';
import { dayMonth, moneyFormatter } from '@/ui/dashboard/founders/format';
import { KpiCard } from '@/ui/kit/KpiCard';

/** Куда ведёт каждая плитка: то, что там открывается, считается тем же числом (тест «плитка = отчёт по ссылке»). */
export const FOUNDERS_TILE_LINKS = { fot: '/a/payroll', cash: '/a/money/flow?tab=where', accounts: '/a/money/accounts', debts: '/a/reports/supplier_debts' } as const;

/**
 * Слот блоков учредителей на «Обзоре сети» (M-88): четыре плитки — ФОТ к выручке, Наличные, Деньги на счетах, Долги поставщикам.
 * Чёрная «Выручка» рисуется самим «Обзором» (одна чёрная на экран). Роль без денег — FORBIDDEN из домена: слот пуст.
 * `data` можно передать готовый (страница уже читала панель), иначе слот читает сам.
 */
export async function FoundersSlot({ ctx, data }: { ctx: Ctx; data?: FoundersDashboard }) {
  const dash = data ?? (await (async () => { const r = await getFoundersDashboard(ctx); return r.ok ? r.data : null; })());
  if (!dash) return null;
  const [t, settings, localeRaw] = await Promise.all([getTranslations('foundersBoard.tile'), getSettings(), getLocale()]);
  const money = moneyFormatter(localeRaw as Locale, settings.currencySymbol);
  const { fot, cash, accounts, debts } = dash.tiles;
  const red = (on: boolean) => (on ? <span className="text-small font-semibold text-red-text">{t('red')}</span> : undefined);
  const sub = (text: string, on: boolean, extra?: string) => <span className="flex flex-col items-end gap-0.5 text-small"><span>{text}</span>{extra && <span>{extra}</span>}{red(on)}</span>;
  return (
    <section className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="founders-slot">
      <KpiCard label={t('fot')} value={fot.pct === null ? t('fotNone') : t('fotValue', { pct: fot.pct })} href={`${FOUNDERS_TILE_LINKS.fot}?month=${fot.month}`}
        testId="tile-fot" tourId="tile-fot" aside={sub(t('fotSub', { amount: money(fot.accrued) }), fot.red)} />
      <KpiCard label={t('cash')} value={money(cash.total)} href={FOUNDERS_TILE_LINKS.cash} testId="tile-cash" tourId="tile-cash" aside={sub(t('cashSub', { amount: money(cash.managerHeld) }), cash.red)} />
      <KpiCard label={t('accounts')} value={money(accounts.total)} href={FOUNDERS_TILE_LINKS.accounts} testId="tile-accounts" tourId="tile-accounts"
        aside={sub(accounts.lastStatement ? t('accountsSub', { date: dayMonth(accounts.lastStatement) }) : t('accountsNone'), accounts.red)} />
      <KpiCard label={t('debts')} value={money(debts.supplier)} href={FOUNDERS_TILE_LINKS.debts} testId="tile-debts" tourId="tile-debts" aside={sub(t('debtsSub', { amount: money(debts.overdue) }), debts.red, debts.prepaid > 0 ? t('debtsPrepaid', { amount: money(debts.prepaid) }) : undefined)} />
    </section>
  );
}
