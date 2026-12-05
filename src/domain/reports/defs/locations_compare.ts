import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { num, sqlReport, str, where } from '../queries/sql';
import { plusesMinusesSql } from '../plusesMinuses';
import type { QueryArgs, ReportDefinition } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, title } from './common';
import { receivedUnitPriceSql } from './received';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

/**
 * Товарная часть «Сравнения ресторанов» (M-92): строка на ресторан и Маркет — приёмок, принято ₽, минус и плюс, открытые тревоги.
 * Принято — правило отчёта received (`receivedUnitPriceSql`), минус и плюс — единственный источник `plusesMinusesSql`.
 * Денежные колонки выручки и расходов допишет M21 в это же определение.
 */
function base({ filters: f }: QueryArgs, s: Settings): SQL {
  const period = range(f.period);
  const where_ = str(f.location);
  return sql`WITH rec AS (
      SELECT r.location_id, count(DISTINCT r.id)::int AS n, coalesce(sum(rl.qty * ${receivedUnitPriceSql()}), 0)::float8 AS v
      FROM documents r JOIN documents i ON i.id = r.source_document_id
      JOIN document_lines rl ON rl.document_id = r.id AND rl.revision = r.current_revision
      ${where([sql`r.type = 'receipt' AND r.status <> 'cancelled'`, period && inLocalDaysSql(sql`r.created_at`, period, s.timezone)])}
      GROUP BY r.location_id),
    pm AS (
      SELECT q.location_id, coalesce(sum(-q.value) FILTER (WHERE q.value < 0), 0)::float8 AS minus,
        coalesce(sum(q.value) FILTER (WHERE q.value > 0), 0)::float8 AS plus
      FROM (${plusesMinusesSql({ from: period?.from ?? null, to: period?.to ?? null }, s.timezone)}) q GROUP BY q.location_id),
    opn AS (SELECT a.location_id::text AS location_id, count(*)::int AS n FROM alerts a
      WHERE a.status IN ('open', 'waiting_explanation') AND a.location_id IS NOT NULL GROUP BY a.location_id)
    SELECT l.id::text AS row_id, l.name AS sort_key, l.name AS location, coalesce(rec.n, 0) AS receipts_count, coalesce(rec.v, 0) AS received_value,
      coalesce(pm.minus, 0) AS shortage_value, coalesce(pm.plus, 0) AS surplus_value, coalesce(opn.n, 0) AS open_alerts
    FROM locations l LEFT JOIN rec ON rec.location_id = l.id LEFT JOIN pm ON pm.location_id = l.id::text LEFT JOIN opn ON opn.location_id = l.id::text
    ${where([sql`l.is_active AND l.type IN ('restaurant', 'market')`, where_ && sql`l.id = ${where_}::uuid`])}`;
}

export const locations_compare: ReportDefinition = {
  id: 'locations_compare', titleKey: title('locations_compare'), group: 'money', access: adminOnly, scope: noScope,
  columns: [col('location', 'text'), col('receiptsCount', 'number', { totals: true }), col('receivedValue', 'money', { totals: true }),
    col('shortageValue', 'money', { totals: true }), col('surplusValue', 'money', { totals: true }), col('openAlerts', 'number', { totals: true })],
  filters: [PERIOD, LOCATION],
  query: {
    page: async (args) => { const s = await getSettings(); return sqlReport({ base: () => base(args, s), toRow: (r) => ({ id: r.row_id, location: r.location,
      receiptsCount: num(r.receipts_count), receivedValue: num(r.received_value), shortageValue: num(r.shortage_value), surplusValue: num(r.surplus_value),
      openAlerts: num(r.open_alerts) }) }).page(args); },
    count: async (args) => { const s = await getSettings(); return sqlReport({ base: () => base(args, s), toRow: () => ({}) }).count(args); },
    totals: async (args) => {
      const s = await getSettings();
      const res = await getDb().execute(sql`SELECT coalesce(sum(q.receipts_count), 0)::int AS rc, coalesce(sum(q.received_value), 0)::float8 AS rv,
        coalesce(sum(q.shortage_value), 0)::float8 AS sv, coalesce(sum(q.surplus_value), 0)::float8 AS pv, coalesce(sum(q.open_alerts), 0)::int AS oa
        FROM (${base(args, s)}) q`);
      const r = (res.rows as Record<string, unknown>[])[0] ?? {};
      return { receiptsCount: num(r.rc), receivedValue: num(r.rv), shortageValue: num(r.sv), surplusValue: num(r.pv), openAlerts: num(r.oa) };
    },
  },
};
