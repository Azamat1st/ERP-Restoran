import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { TimesheetSection } from '@/ui/payroll/TimesheetSection';

/** «Табель команды» точки: управляющий (и приёмщики склада и цеха) ведёт день, смены, часы и штуки. Телефон первым. */
export default async function TimesheetPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  if (!ctx.actingLocationId) return <NoAccess />;
  const { date } = await searchParams;
  return (
    <Screen titleKey="payroll.screen.timesheetTitle" backHref="/l">
      <TimesheetSection ctx={ctx} locationId={ctx.actingLocationId} dateParam={date} baseHref="/l/timesheet?" />
    </Screen>
  );
}
