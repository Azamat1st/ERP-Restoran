import { getLocale } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity';
import { getTimesheetDay } from '@/domain/payroll';
import { localDateIn } from '@/domain/platform';
import type { Ctx, Id, Locale } from '@/domain/platform/types';
import { NoAccess } from '@/ui/kit/NoAccess';
import { TimesheetPanel } from './TimesheetPanel';
import { monthLabel } from './sheet/format';

const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const shiftDay = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Серверная часть табеля: день из адреса (по умолчанию сегодня в поясе бизнеса, будущего нет), состояние дня и панель ввода. */
export async function TimesheetSection({ ctx, locationId, dateParam, baseHref }: { ctx: Ctx; locationId: Id | null; dateParam?: string; baseHref: string }) {
  const [settings, locale] = await Promise.all([getSettings(), getLocale() as Promise<Locale>]);
  const today = localDateIn(ctx.now, settings.timezone);
  const requested = dateParam && ISO_DATE.test(dateParam) ? dateParam : today;
  const date = requested > today ? today : requested;
  const day = await getTimesheetDay(ctx, { locationId, date });
  if (!day.ok) return <NoAccess />;
  const next = shiftDay(date, 1);
  return (
    <TimesheetPanel
      key={`${date}:${locationId ?? 'office'}`}
      screen={day.data}
      today={today}
      prevDate={shiftDay(date, -1)}
      nextDate={next > today ? today : next}
      baseHref={baseHref}
      canClose={can(ctx.actor, 'payroll.timesheet.close', { locationId: locationId ?? undefined })}
      monthLabel={monthLabel(date.slice(0, 7), locale)}
    />
  );
}
