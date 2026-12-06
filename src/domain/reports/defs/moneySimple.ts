// Общее для денежных отчётов второго круга: запрос «страница, счёт, итоги» поверх одной SQL-базы и условия области по ИП и автору.
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import { num, sqlReport } from '../queries/sql';
import type { QueryArgs, ReportQuery, Row } from '../types';

/** База отчёта получает аргументы и пояс бизнеса; строка обязана нести `row_id` и `sort_key` (требование `sqlReport`). */
export type MoneyBase = (args: QueryArgs, timezone: string) => SQL;

async function totalsOf(base: SQL, keys: readonly string[]): Promise<Row> {
  const select = sql.join(keys.map((k) => sql`coalesce(sum(q.${sql.raw(k)}), 0)::float8 AS ${sql.raw(k)}`), sql`, `);
  const res = await getDb().execute(sql`SELECT ${select} FROM (${base}) q`);
  const row = res.rows[0] ?? {};
  return Object.fromEntries(keys.map((k) => [k, num(row[k]) ?? 0]));
}

/** Один `base` питает страницу, счёт и итоги `totalKeys` (колонки базы, которые суммируются). */
export function moneyQuery(base: MoneyBase, toRow: (r: Record<string, unknown>) => Row, totalKeys: readonly string[] = []): ReportQuery {
  const spec = (tz: string) => sqlReport({ base: (a) => base(a, tz), toRow });
  const zone = async () => (await getSettings()).timezone;
  return {
    page: async (args) => spec(await zone()).page(args),
    count: async (args) => spec(await zone()).count(args),
    ...(totalKeys.length > 0 ? { totals: async (args: QueryArgs) => totalsOf(base(args, await zone()), totalKeys) } : {}),
  };
}

const idList = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);

/** Область бухгалтера по ИП (его ИП, пусто — ничего) и автора (свои); `null` — область не ограничивает по этим осям. */
export function entityAuthorConditions(args: QueryArgs, entity: SQL | null, author: SQL | null): SQL[] {
  const out: SQL[] = [];
  const ids = args.scope?.legalEntityIds;
  if (entity && ids) out.push(ids.length > 0 ? sql`${entity} IN (${idList(ids)})` : sql`FALSE`);
  if (author && args.scope?.authorUserId) out.push(sql`${author} = ${args.scope.authorUserId}::uuid`);
  return out;
}
