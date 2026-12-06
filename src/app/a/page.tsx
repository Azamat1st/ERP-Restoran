import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { listUsers } from '@/domain/identity';
import type { Locale } from '@/domain/platform/types';
import { getFoundersDashboard, getPendingDecisions } from '@/domain/reports';
import { AlertCard } from '@/ui/alerts/AlertCard';
import { dayMonth, moneyFormatter, signedPct } from '@/ui/dashboard/founders/format';
import { FoundersSlot } from '@/ui/dashboard/slots/FoundersSlot';
import { PayrollSlot } from '@/ui/dashboard/slots/PayrollSlot';
import { adminCtx, currentCtx } from '@/ui/identity/server';
import { ActionRow } from '@/ui/kit/ActionRow';
import { KpiCard } from '@/ui/kit/KpiCard';
import { ListCard } from '@/ui/kit/ListCard';
import { Screen } from '@/ui/kit/Screen';
import { TONE_CLASSES } from '@/ui/kit/tone';
import { WorkspaceSwitcher } from '@/ui/nav/WorkspaceSwitcher';
import { loadPanel, type PanelSearch } from './panel';
import { taskTitleValues } from '@/ui/nav/taskTitle';

/** Сколько решений показать в «Ждут решения» прямо на «Обзоре»; остальные — в «Задачах». */
const PENDING_SHOWN = 3;

/**
 * «Обзор сети» учредителя (U-18, M-88): переключатель → одна чёрная карточка «Выручка» за вчера → строка действия →
 * «Ждут решения» (всё из источников группы `decide`) → 4 плитки → «Зарплатный проект» → «Все показатели».
 * Графики, план-факт, календарь и товарная панель — на `/a/indicators`. Период для ссылки берётся из адреса.
 */
export default async function AdminHome({ searchParams }: { searchParams: Promise<PanelSearch> }) {
  const ctx = await adminCtx();
  if (!ctx) {
    // Главная гл. бухгалтера — заготовка до таска «Бухгалтерия»: только заголовок роли.
    const viewer = await currentCtx();
    return viewer?.actor.role === 'chief_accountant' ? <Screen titleKey="common.role.chief_accountant"><div data-slot="payroll"><PayrollSlot ctx={viewer} /></div></Screen> : null;
  }
  const sp = await searchParams;
  const [t, tf, localeRaw] = await Promise.all([getTranslations(), getTranslations('foundersBoard'), getLocale()]);
  const [{ settings, dash, shown }, founders, pending, users] = await Promise.all([
    loadPanel(ctx, sp), getFoundersDashboard(ctx), getPendingDecisions(ctx), listUsers(ctx, { active: true })]);
  const money = moneyFormatter(localeRaw as Locale, settings.currencySymbol);
  const employees = (users.ok ? users.data : []).filter((u) => u.role !== 'admin').map((u) => ({ id: u.id, name: `${u.fullName} · ${t(`common.role.${u.role}`)}` }));
  const indicatorsHref = `/a/indicators?${new URLSearchParams({ from: shown.from, to: shown.to, ...(sp.location ? { location: sp.location } : {}) })}`;
  const items = pending.ok ? pending.data.items : [];
  const pendingTotal = pending.ok ? pending.data.total : 0;
  const alerts = new Map((dash.ok ? dash.data.pending : []).map((a) => [a.id, a]));
  const rev = founders.ok ? founders.data.revenue : null;
  const planLine = rev ? (rev.vsPlanPct === null ? tf('revenue.noPlan') : tf('revenue.vsPlan', { pct: signedPct(rev.vsPlanPct) })) : '';
  const weekLine = rev ? (rev.vsWeekPct === null ? tf('revenue.noWeek') : tf('revenue.vsWeek', { pct: signedPct(rev.vsWeekPct) })) : '';

  return (
    <Screen>
      <div className="flex flex-col gap-4">
        <div className="on-dark rounded-control bg-night p-1 lg:hidden"><WorkspaceSwitcher /></div>
        {founders.ok && rev ? (
          <KpiCard variant="dark" label={tf('revenue.title', { date: dayMonth(rev.date) })} value={money(rev.total)}
            href={`/a/money/daily?period_from=${rev.date}&period_to=${rev.date}`} testId="home-card" tourId="kpi"
            aside={<span className="flex flex-col items-end gap-0.5 text-small"><span className={rev.red ? 'font-semibold text-red-text' : undefined}>{planLine}</span><span>{weekLine}</span></span>} />
        ) : (
          <KpiCard variant="dark" label={t('overview.cardTasks')} value={String(pendingTotal)} href="/tasks?group=decide" testId="home-card" tourId="kpi" />
        )}
        <ActionRow label={t('nav.action.find')} icon="search" href="/sections" tourId="action-row" />
        <section aria-label={tf('pending.title')} className="flex flex-col gap-3" data-tour="today" data-testid="pending-decisions">
          <h2 className="text-h2 font-semibold">{tf('pending.title')} <span className="tabular-nums" data-testid="pending-count">{pendingTotal}</span></h2>
          {items.length === 0 ? <p className="text-body text-ink-muted">{tf('pending.empty')}</p> : items.slice(0, PENDING_SHOWN).map((row) => {
            const alert = row.alertId ? alerts.get(row.alertId) : undefined;
            return alert ? <AlertCard key={row.id} alert={alert} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} employees={employees} />
              : <ListCard key={row.id} href={row.href} title={t(row.titleKey, taskTitleValues(row.titleValues))} meta={row.overdue ? t('nav.tasksPage.overdue') : t(`nav.tasksPage.group.${row.group}`)} />;
          })}
          {items.length > 0 && <Link href="/tasks?group=decide" className="text-body font-semibold underline">{tf('pending.all', { count: pendingTotal })}</Link>}
        </section>
        {!dash.ok && <p role="alert" className={`rounded-card border p-4 text-body ${TONE_CLASSES.bad}`}>{t(dash.error.messageKey)}</p>}
        <div data-slot="founders">{founders.ok && <FoundersSlot ctx={ctx} data={founders.data} />}</div>
        <div data-slot="payroll"><PayrollSlot ctx={ctx} /></div>
        <ActionRow label={t('overview.allIndicators')} icon="sliders" href={indicatorsHref} tourId="indicators" />
      </div>
    </Screen>
  );
}
