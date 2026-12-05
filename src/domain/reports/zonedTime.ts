// Значения «с / по» журнала (§3, R19): со смещением — момент как есть; без смещения — настенное время пояса бизнеса.
// Одно правило и для проверки «с не позже по» в движке, и для условия журнала — сессия базы своим поясом сюда не вмешивается.

/** ISO-8601 до минуты, секунд или долей секунды; смещение необязательно (у поля datetime-local его нет). */
const DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?$/i;
const MS_PER_MINUTE = 60_000;

export const isZonedDateTime = (value: string): boolean => {
  const m = DATETIME.exec(value);
  return m !== null && !Number.isNaN(Date.parse(m[7] ? value : `${value}Z`));
};

/** Смещение пояса в момент t, мс (Ташкент: +5 ч). */
function offsetAt(t: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(t / 1000) * 1000;
}

/** Момент значения; null — не ISO-8601. Без смещения — настенное время в timeZone (два прохода — на случай перехода часов). */
export function instantOf(value: string, timeZone: string): Date | null {
  const m = DATETIME.exec(value);
  if (!m || !isZonedDateTime(value)) return null;
  if (m[7]) return new Date(Date.parse(value));
  const wall = Date.parse(`${value}Z`);
  const guess = wall - offsetAt(wall, timeZone);
  return new Date(wall - offsetAt(guess, timeZone));
}

/** «по 11:40» без секунд — вся минута 11:40 включительно: граница — следующая минута, не включая её. */
const isMinutePrecision = (value: string) => DATETIME.exec(value)?.[6] === undefined;

export type IntervalBounds = { from: Date; to: Date; toExclusive: boolean };

/** Границы интервала журнала: created_at ≥ from и (< to, если toExclusive, иначе ≤ to). */
export function intervalBounds(range: { from: string; to: string }, timeZone: string): IntervalBounds | null {
  const from = instantOf(range.from, timeZone);
  const to = instantOf(range.to, timeZone);
  if (!from || !to) return null;
  return isMinutePrecision(range.to)
    ? { from, to: new Date(to.getTime() + MS_PER_MINUTE), toExclusive: true }
    : { from, to, toExclusive: false };
}
