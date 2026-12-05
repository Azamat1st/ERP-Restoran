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
