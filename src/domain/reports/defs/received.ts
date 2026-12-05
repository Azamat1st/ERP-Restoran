import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import { seesMoney } from '@/domain/ledger/access';
import { valuationPriceSql } from '@/domain/purchasing/prices';
import type { Settings } from '@/domain/catalog/types';
import { num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition } from '../types';
import { adminOr, col, LOCATION, ownLocationScope, PERIOD, PRODUCT, qtyCol, title, unitCol } from './common';
import { localDay } from './purchases';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

/**
 * Цена единицы принятого (§9, §12) — одно правило для отчёта received и «Принято ₽» панели: цена закупки (накладная приёмки,
 * иначе цена строки закупки); у отгрузок между точками цены закупки нет — цена оценки на момент приёмки (§9 «для отгрузок»);
 * нет и её — пусто, учёт только в количестве. Алиасы: r — приёмка, i — входящий документ, rl — строка приёмки.
 */
export function receivedUnitPriceSql(): SQL {
  return sql`coalesce(
      (SELECT ril.invoice_price FROM receipt_invoice_lines ril JOIN receipt_invoices ri ON ri.id = ril.receipt_invoice_id
        WHERE ri.receipt_id = r.id AND ril.product_id = rl.product_id AND ril.invoice_price IS NOT NULL ORDER BY ri.created_at DESC LIMIT 1),
      (SELECT sum(il.qty * il.price_per_unit) / nullif(sum(il.qty), 0) FROM document_lines il
        WHERE il.document_id = i.id AND il.revision = i.current_revision AND il.product_id = rl.product_id AND i.type = 'purchase'),
      (${valuationPriceSql(sql`rl.product_id`, sql`r.created_at`)}))`;
}

/** Получено точкой (факт приёмок текущих версий) по товарам; сумма — receivedUnitPriceSql. */
function receivedBase({ filters: f, scope }: QueryArgs, s: Settings): SQL {
  const period = range(f.period);
  const location = scope?.locationId ?? str(f.location);
  return sql`SELECT (r.location_id::text || ':' || rl.product_id::text) AS row_id, (l.name || ':' || p.name) AS sort_key, l.name AS location,
      p.name AS product, p.base_unit AS unit, sum(rl.qty)::float8 AS qty, sum(rl.qty * ${receivedUnitPriceSql()})::float8 AS value
    FROM documents r JOIN documents i ON i.id = r.source_document_id
    JOIN document_lines rl ON rl.document_id = r.id AND rl.revision = r.current_revision
    JOIN locations l ON l.id = r.location_id JOIN products p ON p.id = rl.product_id
    ${where([
      sql`r.type = 'receipt' AND r.status <> 'cancelled'`,
      period && sql`${localDay(sql`r.created_at`, s.timezone)} BETWEEN ${period.from}::date AND ${period.to}::date`,
      location && sql`r.location_id = ${location}::uuid`,
      str(f.product) && sql`rl.product_id = ${f.product}::uuid`,
    ])}
    GROUP BY r.location_id, l.name, rl.product_id, p.name, p.base_unit`;
}

const withSettings = async (args: QueryArgs) => receivedBase(args, await getSettings());

/** Получено точкой за период (рестораны, Маркет; §12). */
export const received: ReportDefinition = {
  id: 'received', titleKey: title('received'), access: adminOr('point_manager'), scope: ownLocationScope,
  columns: [col('location', 'text'), col('product', 'text'), unitCol(), qtyCol('qty'), col('value', 'money', { totals: true })],
  filters: [{ ...PERIOD, required: true }, LOCATION, PRODUCT],
  query: {
    // D07 (§9, §12): сумму видят только роли с деньгами — менеджер получает свои строки без неё.
    page: async (args) => { const s = await getSettings(); const money = seesMoney(args.ctx.actor);
      return sqlReport({ base: () => receivedBase(args, s), toRow: (r) => ({ id: r.row_id, location: r.location, product: r.product, unit: r.unit,
        qty: num(r.qty), ...(money ? { value: r.value === null ? null : Math.round(Number(r.value)) } : {}) }) }).page(args); },
    count: async (args) => {
      const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${await withSettings(args)}) q`);
      return Number(res.rows[0]?.n ?? 0);
    },
    totals: async (args) => {
      if (!seesMoney(args.ctx.actor)) return {};
      const res = await getDb().execute(sql`SELECT round(coalesce(sum(q.value), 0))::float8 AS v FROM (${await withSettings(args)}) q`);
      return { value: num((res.rows as Record<string, unknown>[])[0]?.v) };
    },
  },
};
