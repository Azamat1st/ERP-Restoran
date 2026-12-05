import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, title } from './common';
import { newestFirst } from './purchases';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

/** Строка на инвентаризацию; минус и плюс — из её расхождения по цене оценки, зафиксированной при завершении (у «Начальных остатков» их нет). */
function inventoriesBase({ filters: f }: QueryArgs, s: Settings): SQL {
  const period = range(f.period);
  return sql`SELECT d.id::text AS row_id, ${newestFirst(sql`d.created_at`)} AS sort_key, d.created_at, l.name AS location, d.number, d.kind, d.status,
      u.full_name AS author, (SELECT max(e.at) FROM document_events e WHERE e.document_id = d.id AND e.to_status = 'finished') AS finished_at,
      (SELECT count(*) FROM document_lines dl WHERE dl.document_id = d.id AND dl.revision = d.current_revision)::int AS line_count,
      (SELECT sum(x.shortage_value) FROM discrepancies x WHERE x.inventory_id = d.id AND x.status <> 'superseded')::float8 AS shortage_value,
      (SELECT sum(x.surplus_value) FROM discrepancies x WHERE x.inventory_id = d.id AND x.status <> 'superseded')::float8 AS surplus_value
    FROM documents d LEFT JOIN locations l ON l.id = d.location_id LEFT JOIN users u ON u.id = d.author_user_id
    ${where([
      sql`d.type = 'inventory'`,
      period && inLocalDaysSql(sql`d.created_at`, period, s.timezone),
      str(f.location) && sql`d.location_id = ${f.location}::uuid`,
    ])}`;
}

const base = async (args: QueryArgs) => inventoriesBase(args, await getSettings());
const moneyOf = (v: unknown) => (v === null || v === undefined ? (null as number | null) : num(v));

/** Инвентаризации (§12): точка · номер · вид · начата · завершена · кто · строк · минус ₽ · плюс ₽ · статус. */
export const inventories: ReportDefinition = {
  id: 'inventories', titleKey: title('inventories'), access: adminOnly, scope: noScope,
  columns: [col('location', 'text'), col('number', 'number'), col('kind', 'status', { enumKey: 'common.docKind' }), col('startedAt', 'datetime'),
    col('finishedAt', 'datetime'), col('by', 'text'), col('lineCount', 'number'), col('shortageValue', 'money', { totals: true }),
    col('surplusValue', 'money', { totals: true }), col('status', 'status', { enumKey: 'common.docStatus' })],
  filters: [PERIOD, LOCATION],
  query: {
    page: async (args) => {
      const s = await getSettings();
      return sqlReport({ base: () => inventoriesBase(args, s), toRow: (r) => ({ id: r.row_id, documentId: r.row_id, location: r.location,
        number: num(r.number), kind: r.kind, startedAt: iso(r.created_at), finishedAt: iso(r.finished_at), by: r.author, lineCount: num(r.line_count),
        shortageValue: moneyOf(r.shortage_value), surplusValue: moneyOf(r.surplus_value), status: r.status }) }).page(args);
    },
    count: async (args) => {
      const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${await base(args)}) q`);
      return Number(res.rows[0]?.n ?? 0);
    },
    totals: async (args) => {
      const res = await getDb().execute(sql`SELECT coalesce(sum(q.shortage_value), 0)::float8 AS s, coalesce(sum(q.surplus_value), 0)::float8 AS p
        FROM (${await base(args)}) q`);
      const r = (res.rows as Record<string, unknown>[])[0] ?? {};
      return { shortageValue: num(r.s), surplusValue: num(r.p) };
    },
  },
};
