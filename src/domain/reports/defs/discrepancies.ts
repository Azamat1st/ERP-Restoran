import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { DISCREPANCY_STATUSES } from '@/domain/platform/types';
import { DISCREPANCY_REASONS } from '@/domain/receiving/types';
import { iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition } from '../types';
import { adminOnly, bool, col, LOCATION, noScope, PERIOD, statusFilter, title } from './common';
import { newestFirst } from './purchases';
import { docLink, yesNo } from './receipts';

const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

function discrepanciesBase({ filters: f }: QueryArgs, s: Settings): SQL {
  const period = range(f.period);
  return sql`SELECT d.id::text AS row_id, ${newestFirst(sql`d.created_at`)} AS sort_key, d.created_at, l.name AS location, i.id AS incoming_id,
      i.number AS incoming_number, coalesce(sp.name, fl.name) AS from_name, u.full_name AS received_by, d.shortage_value::float8 AS shortage_value,
      d.surplus_value::float8 AS surplus_value, d.status, d.resolution, rb.full_name AS resolved_by, d.resolved_at, NOT d.is_blind AS not_blind,
      coalesce(r.performed_by_admin, iv.performed_by_admin, false) AS by_admin, dr.data AS reason_data
    FROM discrepancies d LEFT JOIN locations l ON l.id = d.location_id LEFT JOIN documents i ON i.id = d.incoming_document_id
    LEFT JOIN documents r ON r.id = d.receipt_id LEFT JOIN users u ON u.id = r.author_user_id LEFT JOIN suppliers sp ON sp.id = i.supplier_id AND i.type = 'purchase'
    LEFT JOIN locations fl ON fl.id = i.from_location_id LEFT JOIN users rb ON rb.id = d.resolved_by LEFT JOIN documents iv ON iv.id = d.inventory_id
    ${reasonsJoin}
    ${where([
      period && inLocalDaysSql(sql`d.created_at`, period, s.timezone),
      str(f.location) && sql`d.location_id = ${f.location}::uuid`,
      str(f.status) && sql`d.status = ${f.status}`,
    ])}`;
}

/** R31: последнее событие reason_set среди всех расхождений той же приёмки — пересчёт заменяет расхождение, причины остаются (как latestReasons). */
const reasonsJoin = sql`LEFT JOIN LATERAL (SELECT dr_e.data FROM entity_events dr_e
    WHERE dr_e.entity = 'discrepancy' AND dr_e.kind = 'reason_set'
      AND dr_e.entity_id IN (SELECT dr_d.id FROM discrepancies dr_d WHERE dr_d.receipt_id = d.receipt_id)
    ORDER BY dr_e.id DESC LIMIT 1) dr ON true`;

type StoredReasons = { lines?: { reasonCode?: unknown }[]; comment?: unknown } | null;
/** Коды причин в порядке списка, без повторов; подписи — receiving.reason.<код> (колонка flags). */
const reasonCodes = (data: unknown) => {
  const used = new Set(((data as StoredReasons)?.lines ?? []).map((l) => l.reasonCode));
  return DISCREPANCY_REASONS.filter((code) => used.has(code));
};
const reasonComment = (data: unknown) => {
  const c = (data as StoredReasons)?.comment;
  return typeof c === 'string' && c !== '' ? c : null;
};

async function base(args: QueryArgs) { const s = await getSettings(); return discrepanciesBase(args, s); }

/**
 * Расхождения (§12): сумма по цене, зафиксированной при записи; решение, кто и когда; метки «не вслепую» и «выполнил админ»
 * (история 21, §18 № 9) — как в журнале: документ, породивший расхождение (приёмка или инвентаризация), записал админ за точку.
 */
export const discrepancies: ReportDefinition = {
  id: 'discrepancies', titleKey: title('discrepancies'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('location', 'text'), col('incoming', 'link'), col('from', 'text'), col('receivedBy', 'text'),
    col('shortageValue', 'money', { totals: true }), col('surplusValue', 'money', { totals: true }),
    col('status', 'status', { enumKey: 'common.discrepancyStatus' }), col('resolution', 'text'), col('resolvedBy', 'text'),
    col('resolvedAt', 'datetime'), col('reasons', 'flags', { enumKey: 'receiving.reason' }), col('reasonComment', 'text'),
    bool('notBlind'), bool('byAdmin')],
  filters: [PERIOD, LOCATION, statusFilter(DISCREPANCY_STATUSES, 'common.discrepancyStatus')],
  query: {
    page: async (args) => { const s = await getSettings(); return sqlReport({ base: () => discrepanciesBase(args, s), toRow: (r) => ({ id: r.row_id, date: iso(r.created_at),
      location: r.location, incoming: docLink(r.incoming_id, r.incoming_number), from: r.from_name, receivedBy: r.received_by,
      shortageValue: num(r.shortage_value), surplusValue: num(r.surplus_value), status: r.status, resolution: r.resolution, resolvedBy: r.resolved_by,
      resolvedAt: iso(r.resolved_at), reasons: reasonCodes(r.reason_data), reasonComment: reasonComment(r.reason_data), notBlind: yesNo(r.not_blind), byAdmin: yesNo(r.by_admin) }) }).page(args); },
    count: async (args) => {
      const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${await base(args)}) q`);
      return Number(res.rows[0]?.n ?? 0);
    },
    totals: async (args) => {
      const res = await getDb().execute(sql`SELECT coalesce(sum(q.shortage_value), 0)::float8 AS s, coalesce(sum(q.surplus_value), 0)::float8 AS p FROM (${await base(args)}) q`);
      const r = (res.rows as Record<string, unknown>[])[0] ?? {};
      return { shortageValue: num(r.s), surplusValue: num(r.p) };
    },
  },
};
