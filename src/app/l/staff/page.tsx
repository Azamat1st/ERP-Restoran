import { getTranslations } from 'next-intl/server';
import { getSettings, listLocations } from '@/domain/catalog';
import { listEmployees } from '@/domain/payroll';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { EmployeeRows } from '@/ui/payroll/EmployeeRows';
import { RequestList } from '@/ui/payroll/RequestList';
import { loadRequestItems } from '@/ui/payroll/requests';

/** Сотрудники точки (управляющий): список без ставок, свои заявки, «Добавить» и «Табель». Чужую точку отсекает проекция домена. */
export default async function StaffPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const locationId = ctx.actingLocationId;
  if (!locationId) return <NoAccess />;
  const t = await getTranslations('payroll.screen');
  const [list, requests, settings, locs] = await Promise.all([
    listEmployees(ctx, { locationId, status: ['active', 'pending', 'returned'] }), loadRequestItems(ctx), getSettings(), listLocations(ctx, {}),
  ]);
  if (!list.ok) return <NoAccess />;
  const names = new Map((locs.ok ? locs.data : []).map((l) => [l.id, l.name]));
  return (
    <Screen titleKey="payroll.screen.staffTitle" backHref="/l" primaryAction={{ labelKey: 'payroll.screen.list.add', href: '/l/staff/new' }}>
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
