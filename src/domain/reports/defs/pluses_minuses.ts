import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import { PM_RESOLUTIONS, PM_SOURCES, type PmFilter, plusesMinusesSql } from '../plusesMinuses';
import { iso, num, sqlReport, str } from '../queries/sql';
import type { FilterValues, QueryArgs, ReportDefinition } from '../types';
import { adminOnly, bool, col, filter, LOCATION, noScope, PERIOD, PRODUCT, qtyCol, title } from './common';
import { docLink, yesNo } from './receipts';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

function pmFilter(f: FilterValues): PmFilter {
  const period = range(f.period);
  return { from: period?.from ?? null, to: period?.to ?? null, locationId: str(f.location), productId: str(f.product),
    source: str(f.source), resolution: str(f.resolution) };
}

async function base({ filters }: QueryArgs): Promise<SQL> {
  const { timezone } = await getSettings();
  return plusesMinusesSql(pmFilter(filters), timezone);
}

const signed = (v: unknown, sign: 1 | -1) => (v === null || v === undefined ? null : Math.max(0, sign * Number(v)));

/**
 * Плюсы и минусы (§12, история 88): строки из той же выборки, что у панели (plusesMinusesSql). value — «итого» строки со знаком;
 * plus / minus — она же по сторонам; итоги — по фильтру (с фильтром «Точка» — итоги этой точки).
 */
export const pluses_minuses: ReportDefinition = {
  id: 'pluses_minuses', titleKey: title('pluses_minuses'), access: adminOnly, scope: noScope,
  columns: [col('location', 'text'), col('date', 'date'), col('source', 'status', { enumKey: 'reports.pmSource' }), col('document', 'link'),
    col('product', 'text'), qtyCol('expected'), qtyCol('actual'), qtyCol('diff'), col('plus', 'money', { totals: true }),
    col('minus', 'money', { totals: true }), col('value', 'money', { totals: true }),
    col('resolution', 'status', { enumKey: 'reports.resolution' }), col('resolvedBy', 'text'), col('resolvedAt', 'datetime'), bool('notBlind')],
  filters: [PERIOD, LOCATION, PRODUCT, filter('source', 'status', { options: PM_SOURCES, enumKey: 'reports.pmSource' }),
    filter('resolution', 'status', { options: PM_RESOLUTIONS, enumKey: 'reports.resolution' })],
  query: {
    page: async (args) => {
      const sqlBase = await base(args);
      return sqlReport({ base: () => sqlBase, toRow: (r) => ({ id: r.row_id, locationId: r.location_id, location: r.location, date: iso(r.at),
        source: r.source, document: docLink(r.document_id, r.document_number), product: r.product, unit: r.unit, expected: num(r.expected),
        actual: num(r.actual), diff: num(r.diff), plus: signed(r.value, 1), minus: signed(r.value, -1), value: num(r.value),
        resolution: r.resolution, resolvedBy: r.resolved_by, resolvedAt: iso(r.resolved_at), notBlind: yesNo(r.not_blind) }) }).page(args);
    },
    count: async (args) => {
      const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${await base(args)}) q`);
      return Number(res.rows[0]?.n ?? 0);
    },
    totals: async (args) => {
      const res = await getDb().execute(sql`SELECT coalesce(sum(CASE WHEN q.value > 0 THEN q.value ELSE 0 END), 0)::float8 AS plus,
          coalesce(sum(CASE WHEN q.value < 0 THEN -q.value ELSE 0 END), 0)::float8 AS minus, coalesce(sum(q.value), 0)::float8 AS value
        FROM (${await base(args)}) q`);
      const r = (res.rows as Record<string, unknown>[])[0] ?? {};
      return { plus: num(r.plus), minus: num(r.minus), value: num(r.value) };
    },
  },
};
