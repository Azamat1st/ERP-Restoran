// Пояс бизнеса (§3) в SQL — одно правило для «местная дата момента», «местная дата → границы суток» и «момент в днях периода».
// Пояс передаётся явно (строка IANA или SQL-выражение): пояс сессии базы ни на что не влияет.
import { type SQL, sql } from 'drizzle-orm';
import type { LocalDate } from './types';

type Zone = string | SQL;
type Day = LocalDate | SQL;
const asDate = (day: Day) => (typeof day === 'string' ? sql`${day}::date` : sql`(${day})::date`);

/** Местная дата момента (date). */
export const localDaySql = (at: SQL, tz: Zone) => sql`(${at} AT TIME ZONE ${tz})::date`;

/** Местная дата момента текстом «YYYY-MM-DD» (не зависит от DateStyle). */
export const localDayTextSql = (at: SQL, tz: Zone) => sql`to_char(${at} AT TIME ZONE ${tz}, 'YYYY-MM-DD')`;

/** Начало местного дня — момент (timestamptz). */
export const dayStartSql = (day: Day, tz: Zone) => sql`(${asDate(day)}::timestamp AT TIME ZONE ${tz})`;

/** Конец местного дня — начало следующего, само не входит. */
export const dayEndSql = (day: Day, tz: Zone) => sql`((${asDate(day)} + 1)::timestamp AT TIME ZONE ${tz})`;

/** Момент в местных днях from..to включительно; границы — моменты, функция над колонкой не нужна (индекс по времени работает). */
export function inLocalDaysSql(at: SQL, p: { from?: LocalDate | null; to?: LocalDate | null }, tz: Zone): SQL {
  const parts = [p.from && sql`${at} >= ${dayStartSql(p.from, tz)}`, p.to && sql`${at} < ${dayEndSql(p.to, tz)}`]
    .filter((x): x is SQL => Boolean(x));
  return parts.length === 0 ? sql`TRUE` : sql`(${sql.join(parts, sql` AND `)})`;
}
