import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition } from '../types';
import { adminOnly, col, noScope, PERIOD, PERSON, title } from './common';
import { localDay } from './purchases';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

/**
 * Строка на автора закупок за период. Отменённые закупки (дубль, ошибка) не считаются. Сумма — как в «Закупках»: строки текущей ревизии.
 * Расхождения и минус — по приёмкам этих закупок (кроме заменённых пересчётом); тревоги роста цены — поднятые этими закупками.
 */
function purchasersBase({ filters: f }: QueryArgs, s: Settings): SQL {
  const period = range(f.period);
  return sql`SELECT u.id::text AS row_id, u.full_name AS sort_key, u.full_name AS purchaser, count(*)::int AS purchase_count,
      sum(ls.total)::float8 AS sum, round(100.0 * count(*) FILTER (WHERE d.no_receipt) / count(*), 1)::float8 AS no_receipt_pct,
      (count(*) FILTER (WHERE d.without_task))::int AS without_task, sum(dc.n)::int AS discrepancy_count, sum(dc.shortage)::float8 AS shortage_value,
      sum(pg.n)::int AS price_growth_alerts
    FROM documents d JOIN users u ON u.id = d.author_user_id
    CROSS JOIN LATERAL (SELECT coalesce(sum(round(dl.qty * coalesce(dl.price_per_unit, 0))), 0) AS total FROM document_lines dl
      WHERE dl.document_id = d.id AND dl.revision = d.current_revision) ls
    CROSS JOIN LATERAL (SELECT count(*) AS n, coalesce(sum(x.shortage_value), 0) AS shortage FROM discrepancies x
      WHERE x.incoming_document_id = d.id AND x.status <> 'superseded') dc
    CROSS JOIN LATERAL (SELECT count(*) AS n FROM alerts a WHERE a.document_id = d.id AND a.type = 'price_growth') pg
    ${where([
      sql`d.type = 'purchase'`,
      sql`d.status <> 'cancelled'`,
      period && sql`${localDay(sql`d.created_at`, s.timezone)} BETWEEN ${period.from}::date AND ${period.to}::date`,
      str(f.person) && sql`d.author_user_id = ${f.person}::uuid`,
    ])}
    GROUP BY u.id, u.full_name`;
}

async function base(args: QueryArgs) { const s = await getSettings(); return purchasersBase(args, s); }

/** Закупщики (§12): закупщик · закупок · сумма · доля без чека % · без задачи · расхождений · минус ₽ · тревог роста цены. */
export const purchasers: ReportDefinition = {
  id: 'purchasers', titleKey: title('purchasers'), access: adminOnly, scope: noScope,
  columns: [col('purchaser', 'text'), col('purchaseCount', 'number'), col('sum', 'money', { totals: true }), col('noReceiptPct', 'percent'),
    col('withoutTask', 'number'), col('discrepancyCount', 'number'), col('shortageValue', 'money', { totals: true }), col('priceGrowthAlerts', 'number')],
  filters: [PERIOD, PERSON],
  query: {
    page: async (args) => { const s = await getSettings(); return sqlReport({ base: () => purchasersBase(args, s), toRow: (r) => ({ id: r.row_id,
      purchaser: r.purchaser, purchaseCount: num(r.purchase_count), sum: num(r.sum), noReceiptPct: num(r.no_receipt_pct), withoutTask: num(r.without_task),
      discrepancyCount: num(r.discrepancy_count), shortageValue: num(r.shortage_value), priceGrowthAlerts: num(r.price_growth_alerts) }) }).page(args); },
    count: async (args) => {
      const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${await base(args)}) q`);
      return Number(res.rows[0]?.n ?? 0);
    },
    totals: async (args) => {
      const res = await getDb().execute(sql`SELECT coalesce(sum(q.sum), 0)::float8 AS sum, coalesce(sum(q.shortage_value), 0)::float8 AS shortage
        FROM (${await base(args)}) q`);
      const r = (res.rows as Record<string, unknown>[])[0] ?? {};
      return { sum: num(r.sum), shortageValue: num(r.shortage) };
    },
  },
};
