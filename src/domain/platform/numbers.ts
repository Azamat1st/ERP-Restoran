import { sql } from 'drizzle-orm';
import type { Tx } from './db';
import { NUMBER_SERIES, type NumberSeries } from './types';

const SEQUENCE_BY_SERIES = Object.fromEntries(NUMBER_SERIES.map((series) => [series, `number_${series}`])) as Record<
  NumberSeries,
  string
>;

/** Следующий сквозной номер серии из последовательности Postgres (§7 «Номера»): без повторов, без сброса. */
export async function nextNumber(tx: Tx, series: NumberSeries): Promise<number> {
  const sequence = SEQUENCE_BY_SERIES[series];
  if (!sequence) throw new Error(`Неизвестная серия номеров: ${String(series)}`);
  const result = await tx.execute<{ n: string }>(sql`select nextval(${sequence}::regclass) as n`);
  return Number(result.rows[0]?.n);
}
