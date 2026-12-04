// Запрос отчёта поверх SQL: база отдаёт sort_key и row_id, движок режет страницу по ключу (sort_key, row_id).
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import type { QueryArgs, ReportQuery, Row } from '../types';

type DbRow = Record<string, unknown>;
type SqlReportSpec = {
  /** Подзапрос; обязательно выбирает text-колонки sort_key и row_id. */
  base: (args: QueryArgs) => SQL;
  toRow: (row: DbRow) => Row;
  /** Дозаполнить строки страницы (например, блокировки PIN). */
  enrich?: (rows: Row[], args: QueryArgs) => Promise<Row[]>;
};

export function sqlReport(spec: SqlReportSpec): ReportQuery {
  return {
    async page({ after, limit, ...args }) {
      const keyset = after ? sql`WHERE (q.sort_key, q.row_id) > (${after[0]}, ${after[1]})` : sql``;
      const result = await getDb().execute<DbRow>(sql`SELECT * FROM (${spec.base(args)}) q ${keyset} ORDER BY q.sort_key, q.row_id LIMIT ${limit}`);
      const rows = result.rows.map(spec.toRow);
      return {
        rows: spec.enrich ? await spec.enrich(rows, args) : rows,
        keys: result.rows.map((r): [string, string] => [String(r.sort_key), String(r.row_id)]),
      };
    },
    async count(args) {
      const result = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${spec.base(args)}) q`);
      return Number(result.rows[0]?.n ?? 0);
    },
  };
}

/** WHERE из непустых условий. */
export function where(conditions: (SQL | '' | null | false | undefined)[]): SQL {
  const list = conditions.filter((c): c is SQL => Boolean(c));
  return list.length > 0 ? sql`WHERE ${sql.join(list, sql` AND `)}` : sql``;
}

/** Поиск по части текста: % и _ из ввода — буквально. */
export const contains = (text: string) => `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
export const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
export const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
export const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? new Date(v).toISOString() : null);
