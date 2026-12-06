import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { listEmployees } from '@/domain/payroll';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { EmployeeRows } from '@/ui/payroll/EmployeeRows';
import { PayoutsPanel } from '@/ui/payroll/PayoutsPanel';
import { RequestList } from '@/ui/payroll/RequestList';
import { loadRequestItems } from '@/ui/payroll/requests';
import { CheckPanel } from '@/ui/payroll/sheet/CheckPanel';
import { SheetPanel, type SheetSearch } from '@/ui/payroll/sheet/SheetPanel';
import { TimesheetSection } from '@/ui/payroll/TimesheetSection';

type Search = SheetSearch & { tab?: string; loc?: string; date?: string };

const OFFICE = 'office';

/** «Зарплатный проект» (/a/payroll): «Зарплатная ведомость» (по умолчанию), «Проверка месяца», «Сотрудники» (заявки, список, добавить, загрузка) и «Табель». /a пускает гл. бухгалтера, поэтому `currentCtx`. */
export default async function PayrollPage({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (ctx.actor.role !== 'admin' && ctx.actor.role !== 'chief_accountant') return <NoAccess />;
  const sp = await searchParams;
  const t = await getTranslations('payroll.screen');
  const tab = sp.tab === 'timesheet' || sp.tab === 'employees' || sp.tab === 'check' || sp.tab === 'payouts' ? sp.tab : 'sheet';
  const tabs = { activeId: tab, items: [
    { id: 'sheet', label: t('tab.sheet'), href: '/a/payroll' },
    { id: 'payouts', label: t('tab.payouts'), href: '/a/payroll?tab=payouts' },
    { id: 'check', label: t('tab.check'), href: '/a/payroll?tab=check' },
    { id: 'employees', label: t('tab.employees'), href: '/a/payroll?tab=employees' },
    { id: 'timesheet', label: t('tab.timesheet'), href: '/a/payroll?tab=timesheet' },
  ] };
  if (tab === 'sheet') return <Screen titleKey="payroll.screen.title" tabs={tabs}><SheetPanel ctx={ctx} sp={sp} /></Screen>;
  if (tab === 'payouts') return <Screen titleKey="payroll.screen.title" tabs={tabs}><PayoutsPanel ctx={ctx} monthParam={sp.month} /></Screen>;
  if (tab === 'check') return <Screen titleKey="payroll.screen.title" tabs={tabs}><CheckPanel ctx={ctx} monthParam={sp.month} /></Screen>;
  const [settings, locs] = await Promise.all([getSettings(), listLocations(ctx, {})]);
  const locations = locs.ok ? locs.data.filter((l) => l.isActive) : [];
  const names = new Map(locations.map((l) => [l.id, l.name]));
  if (tab === 'timesheet') {
    // Первый вход — точка пользователя или первая точка, «Офис» только если точек нет.
    const firstPlace = ctx.actingLocationId && names.has(ctx.actingLocationId) ? ctx.actingLocationId : locations[0]?.id ?? OFFICE;
    const place = sp.place && (sp.place === OFFICE || names.has(sp.place)) ? sp.place : firstPlace;
    const locationId = place === OFFICE ? null : place;
    return (
      <Screen titleKey="payroll.screen.title" tabs={tabs}>
        <div className="space-y-4">
          <nav className="flex flex-wrap gap-2" aria-label={t('timesheet.place')}>
            {[{ id: OFFICE, name: t('timesheet.office') }, ...locations].map((p) => (
              <Link key={p.id} href={`/a/payroll?tab=timesheet&place=${p.id}`} aria-current={p.id === place ? 'page' : undefined}
                className={p.id === place ? `${PRIMARY_BUTTON} !w-auto` : SECONDARY_BUTTON}>{p.name}</Link>
            ))}
          </nav>
          <TimesheetSection ctx={ctx} locationId={locationId} dateParam={sp.date} baseHref={`/a/payroll?tab=timesheet&place=${place}&`} />
        </div>
      </Screen>
    );
  }
  const locationFilter = sp.loc === OFFICE ? null : sp.loc && names.has(sp.loc) ? sp.loc : undefined;
  const [list, requests] = await Promise.all([
    listEmployees(ctx, { search: sp.q, locationId: locationFilter, status: ['active', 'pending'] }),
    loadRequestItems(ctx),
  ]);
  return (
    <Screen titleKey="payroll.screen.title" tabs={tabs} primaryAction={{ labelKey: 'payroll.screen.list.add', href: '/a/payroll/new' }}>
      <div className="space-y-6">
        <section className="space-y-3">
          <h2 className="text-h2">{t('requests.title')}</h2>
          <RequestList items={requests} />
        </section>
        <section className="space-y-3">
          <form method="get" className="flex gap-2">
            <input name="q" defaultValue={sp.q ?? ''} placeholder={t('list.search')} aria-label={t('list.search')} className={INPUT} />
            <select name="loc" defaultValue={sp.loc ?? ''} className={INPUT} aria-label={t('hire.location')}>
              <option value="">{t('list.allLocations')}</option>
              <option value={OFFICE}>{t('list.office')}</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <button type="submit" className={SECONDARY_BUTTON}>{t('list.find')}</button>
          </form>
          <Link href="/a/payroll/import" className={SECONDARY_BUTTON}>{t('list.import')}</Link>
          {list.ok ? <EmployeeRows cards={list.data} locationNames={names} currencySymbol={settings.currencySymbol} /> : <NoAccess />}
        </section>
      </div>
    </Screen>
  );
}
