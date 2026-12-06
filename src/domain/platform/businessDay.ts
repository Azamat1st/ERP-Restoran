// Пояс бизнеса (§3) — одно правило для «сегодня», настенного времени и интервала ссылок «00:00–23:59».
// Без зависимостей: годится и браузеру (импортировать этот файл напрямую, не через '@/domain/platform').
import type { LocalDate } from './types';

/** Настенное время момента в поясе бизнеса до секунды: «2026-12-04T23:59:07». Сессия базы и пояс сервера не влияют. */
export function localDateTimeIn(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
}

/** «Сегодня» (дата момента) в поясе бизнеса: «2026-12-04». */
export const localDateIn = (at: Date, timeZone: string): LocalDate => localDateTimeIn(at, timeZone).slice(0, 10);

/** Интервал журнала (местное время, вид поля datetime-local) на дни from..to: с 00:00 первого по 23:59 последнего — «по» до минуты включает всю минуту. */
export const localDaysInterval = (p: { from: LocalDate; to: LocalDate }) => ({ from: `${p.from}T00:00`, to: `${p.to}T23:59` });

const DAY_MS = 86_400_000;
const DAYS_IN_WEEK = 7;
const dayOf = (d: LocalDate): Date => new Date(`${d}T00:00:00Z`);
const textOf = (d: Date): LocalDate => d.toISOString().slice(0, 10);
const shift = (d: LocalDate, days: number): LocalDate => textOf(new Date(dayOf(d).getTime() + days * DAY_MS));

/**
 * «Прошлая неделя» (R44): полная неделя пн–вс перед текущей; в воскресенье текущая ещё не кончилась, поэтому берётся предыдущая.
 * `today` — «сегодня» в поясе бизнеса (`localDateIn`).
 */
export function previousWeek(today: LocalDate): { from: LocalDate; to: LocalDate } {
  const sinceMonday = (dayOf(today).getUTCDay() + DAYS_IN_WEEK - 1) % DAYS_IN_WEEK;
  const monday = shift(today, -sinceMonday);
  return { from: shift(monday, -DAYS_IN_WEEK), to: shift(monday, -1) };
}

/** «Прошлый месяц» (R44): календарный месяц перед месяцем `today`, с 1-го по последнее число. */
export function previousMonth(today: LocalDate): { from: LocalDate; to: LocalDate } {
  const firstOfThis = `${today.slice(0, 8)}01`;
  const to = shift(firstOfThis, -1);
  return { from: `${to.slice(0, 8)}01`, to };
}
