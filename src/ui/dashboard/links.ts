// Ссылки панели на отфильтрованные отчёты и экраны (§12: «числа со ссылкой на отфильтрованный отчёт»).
import { localDateTimeIn, localDaysInterval } from '@/domain/platform/businessDay';
import type { Id, LocalDate } from '@/domain/platform/types';
import type { ReportId } from '@/domain/reports/types';
import { filtersToQuery } from '@/ui/table/query';

export type PanelFilters = { from: LocalDate; to: LocalDate; locationId: Id | null; productId: Id | null };

export const reportHref = (id: ReportId, filters: Record<string, unknown>) => `/a/reports/${id}?${filtersToQuery(filters)}`;
export const periodOf = (f: PanelFilters) => ({ period: { from: f.from, to: f.to } });

/** «Показать в журнале» (история 84): журнал точки за ±15 минут вокруг документа или тревоги. */
export const JOURNAL_WINDOW_MINUTES = 15;
const MS_PER_MINUTE = 60_000;

/** Момент как настенное время пояса бизнеса до минуты — `YYYY-MM-DDTHH:mm`, вид поля datetime-local журнала (§3). */
export function localMinute(at: number, timeZone: string): string {
  return localDateTimeIn(new Date(at), timeZone).slice(0, 16);
}

/** Контракт с экраном журнала: /a/journal?location=<uuid>&interval_from=<местное время>&interval_to=<местное время>. */
export function journalHref(locationId: string, at: string, timeZone: string): string {
  const t = Date.parse(at);
  const w = JOURNAL_WINDOW_MINUTES * MS_PER_MINUTE;
  const q = new URLSearchParams({ location: locationId, interval_from: localMinute(t - w, timeZone), interval_to: localMinute(t + w, timeZone) });
  return `/a/journal?${q}`;
}

/** Журнал за период панели: с 00:00 первого дня по 23:59 последнего — «по» до минуты включает всю последнюю минуту. */
export function journalPeriodHref(f: PanelFilters, _timeZone: string, extra: Record<string, string> = {}): string {
  const q = filtersToQuery({ location: f.locationId, product: f.productId, ...extra, interval: journalPeriod(f) });
  return `/a/journal?${q}`;
}

/** Интервал журнала для дней панели (тот же, что считает плитка «выполнил админ»). */
export const journalPeriod = localDaysInterval;

/** Адрес панели с теми же фильтрами и заменой части из них. */
export function panelHref(current: Record<string, string | undefined>, patch: Record<string, string | null>, base = '/a'): string {
  const q = new URLSearchParams(Object.entries({ ...current, ...patch }).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''));
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}
