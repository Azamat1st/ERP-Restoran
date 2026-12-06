import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { defaultPayrollMonth, getPayrollScreen, listEmployees } from '@/domain/payroll';
import type { Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { EmployeeRows } from '@/ui/payroll/EmployeeRows';
import { RequestList } from '@/ui/payroll/RequestList';
import { loadRequestItems } from '@/ui/payroll/requests';
import { monthLabel } from '@/ui/payroll/sheet/format';
import { SheetRows } from '@/ui/payroll/sheet/SheetRows';
import { SheetTiles } from '@/ui/payroll/sheet/SheetTiles';

/** Сотрудники точки (управляющий): список без ставок, свои заявки, «Добавить» и «Табель». Чужую точку отсекает проекция домена. */
export default async function StaffPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const locationId = ctx.actingLocationId;
  if (!locationId) return <NoAccess />;
  const t = await getTranslations('payroll.screen');
  const tab = (await searchParams).tab === 'to_pay' ? 'to_pay' : 'staff';
  const tabs = { activeId: tab, items: [{ id: 'staff', label: t('tab.employees'), href: '/l/staff' }, { id: 'to_pay', label: t('tab.toPay'), href: '/l/staff?tab=to_pay' }] };
  if (tab === 'to_pay') return <ToPayTab ctx={ctx} locationId={locationId} tabs={tabs} />;
  const [list, requests, settings, locs] = await Promise.all([
    listEmployees(ctx, { locationId, status: ['active', 'pending', 'returned'] }), loadRequestItems(ctx), getSettings(), listLocations(ctx, {}),
  ]);
  if (!list.ok) return <NoAccess />;
  const names = new Map((locs.ok ? locs.data : []).map((l) => [l.id, l.name]));
  return (
    <Screen titleKey="payroll.screen.staffTitle" backHref="/l" tabs={tabs} primaryAction={{ labelKey: 'payroll.screen.list.add', href: '/l/staff/new' }}>
      <div className="space-y-6">
        <a href="/l/timesheet" className="flex min-h-control items-center justify-center rounded-control border border-line-input bg-white px-4 text-body font-semibold text-ink">{t('timesheetTitle')}</a>
        {requests.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-h2">{t('requests.title')}</h2>
            <RequestList items={requests} />
          </section>
        )}
        <EmployeeRows cards={list.data} locationNames={names} currencySymbol={settings.currencySymbol} />
      </div>
    </Screen>
  );
}

type Ctx = NonNullable<Awaited<ReturnType<typeof currentCtx>>>;

/** Вкладка «К выдаче» (M-77, проекция `to_pay`): только своя точка — авансы, долги, к выдаче; ставок, ИП и условий нет. */
async function ToPayTab({ ctx, locationId, tabs }: { ctx: Ctx; locationId: string; tabs: { activeId: string; items: { id: string; label: string; href: string }[] } }) {
  const [t, settings, localeRaw] = await Promise.all([getTranslations('payroll'), getSettings(), getLocale()]);
  const month = await defaultPayrollMonth(ctx.now);
  const result = await getPayrollScreen(ctx, { month, place: locationId });
  if (!result.ok) return <NoAccess />;
  const locale = localeRaw as Locale;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const screen = result.data;
  return (
    <Screen titleKey="payroll.screen.staffTitle" backHref="/l" tabs={tabs}>
      <div className="space-y-4" data-testid="to-pay-tab">
        <div>
          <h2 className="text-h2 font-semibold">{t('sheet.toPayTab.title')} · {monthLabel(month, locale)}</h2>
          <p className="text-small text-ink-muted">{t('sheet.toPayTab.hint')}</p>
        </div>
        <SheetTiles tiles={screen.tiles} t={t} money={money} />
        {screen.groups.length === 0 ? <p className="text-body text-ink-muted">{t('sheet.empty')}</p>
          : <SheetRows groups={screen.groups} view={screen.view === 'official' || screen.view === 'to_pay' ? screen.view : 'full'} month={month} t={t} money={money} locationNames={new Map()} />}
      </div>
    </Screen>
  );
}
