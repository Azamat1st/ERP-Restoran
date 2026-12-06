import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { listUsers } from '@/domain/identity';
import { countMyTasks } from '@/domain/reports';
import { AlertCard } from '@/ui/alerts/AlertCard';
import { DailyChart } from '@/ui/dashboard/Chart';
import { OVERVIEW_TILE_IDS } from '@/ui/dashboard/overview';
import { FoundersSlot } from '@/ui/dashboard/slots/FoundersSlot';
import { PayrollSlot } from '@/ui/dashboard/slots/PayrollSlot';
import { Tiles } from '@/ui/dashboard/Tiles';
import { adminCtx, currentCtx } from '@/ui/identity/server';
import { ActionRow } from '@/ui/kit/ActionRow';
import { KpiCard } from '@/ui/kit/KpiCard';
import { Screen } from '@/ui/kit/Screen';
import { TONE_CLASSES } from '@/ui/kit/tone';
import { WorkspaceSwitcher } from '@/ui/nav/WorkspaceSwitcher';
import { loadPanel, type PanelSearch } from './panel';

/** Сколько решений показать в «Ждут решения» прямо на «Обзоре»; остальные — в «Задачах». */
const PENDING_SHOWN = 3;

/**
 * «Обзор сети» (U-18, U.3.5): переключатель → одна чёрная карточка «Ждут решения» → строка действия → решения без перехода →
 * ≤ 4 плиток-итогов → слоты «Зарплатный проект» и блоки учредителей → один график → «Все показатели».
 * Период и точку берёт из адреса (`preset`, `from`, `to`, `location`) — как «Все показатели».
 */
export default async function AdminHome({ searchParams }: { searchParams: Promise<PanelSearch> }) {
  const ctx = await adminCtx();
  if (!ctx) {
    // Главная гл. бухгалтера — заготовка до таска «Бухгалтерия»: только заголовок роли.
    const viewer = await currentCtx();
    return viewer?.actor.role === 'chief_accountant' ? <Screen titleKey="common.role.chief_accountant"><div data-slot="payroll"><PayrollSlot ctx={viewer} /></div></Screen> : null;
  }
  const sp = await searchParams;
  const t = await getTranslations();
  const [{ settings, dash, shown, filters }, decide, users] = await Promise.all([
    loadPanel(ctx, sp), countMyTasks(ctx, { group: 'decide' }), listUsers(ctx, { active: true })]);
  const employees = (users.ok ? users.data : []).filter((u) => u.role !== 'admin').map((u) => ({ id: u.id, name: `${u.fullName} · ${t(`common.role.${u.role}`)}` }));
  const indicatorsHref = `/a/indicators?${new URLSearchParams({ from: shown.from, to: shown.to, ...(sp.location ? { location: sp.location } : {}) })}`;

  return (
    <Screen>
      <div className="flex flex-col gap-4">
        <div className="lg:hidden"><WorkspaceSwitcher /></div>
        <KpiCard variant="dark" label={t('overview.cardTasks')} value={String(decide)} href="/tasks?group=decide" testId="home-card" tourId="kpi" />
        <ActionRow label={t('nav.action.find')} icon="search" href="/sections" tourId="action-row" />
        {!dash.ok ? <p role="alert" className={`rounded-card border p-4 text-body ${TONE_CLASSES.bad}`}>{t(dash.error.messageKey)}</p> : (
          <>
            <section aria-label={t('dashboard.pending.title')} className="flex flex-col gap-3" data-tour="today">
              <h2 className="text-h2 font-semibold">{t('dashboard.pending.title')}</h2>
              {dash.data.pending.length === 0 ? <p className="text-body text-ink-muted">{t('dashboard.pending.empty')}</p>
                : dash.data.pending.slice(0, PENDING_SHOWN).map((a) => (
                  <AlertCard key={a.id} alert={a} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} employees={employees} />))}
              {dash.data.tiles.openAlerts > Math.min(dash.data.pending.length, PENDING_SHOWN) && (
                <Link href="/a/alerts" className="text-body font-semibold underline">{t('dashboard.pending.all', { count: dash.data.tiles.openAlerts })}</Link>)}
            </section>
            <p className="text-small text-ink-muted">{shown.from === shown.to ? t('overview.periodDay', { date: shown.from }) : t('overview.periodRange', { from: shown.from, to: shown.to })}</p>
            <Tiles tiles={dash.data.tiles} f={filters} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} only={OVERVIEW_TILE_IDS} />
            <div data-slot="payroll"><PayrollSlot ctx={ctx} /></div>
            <div data-slot="founders"><FoundersSlot ctx={ctx} /></div>
            <section className="flex flex-col gap-3">
              <h2 className="text-h2 font-semibold">{t('dashboard.chart.title')}</h2>
              <DailyChart days={dash.data.daily} currencySymbol={settings.currencySymbol} />
            </section>
            <ActionRow label={t('overview.allIndicators')} icon="sliders" href={indicatorsHref} tourId="indicators" />
          </>
        )}
      </div>
    </Screen>
  );
}
