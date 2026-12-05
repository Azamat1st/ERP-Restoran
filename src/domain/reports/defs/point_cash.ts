// «Ежедневный отчёт» менеджера кассы (С12, M-28): наличные точек за день без выручки по каналам и расходов.
import { type SQL, sql } from 'drizzle-orm';
import { num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, Row } from '../types';
import { col, LOCATION, PERIOD, title } from './common';
import { locationConditions } from './locationScope';
import { moneyReportScope } from './moneyPending';

type Period = { from?: string | null; to?: string | null };
const periodOf = (v: unknown): Period => (v && typeof v === 'object' ? (v as Period) : {});
const ROLES = ['admin', 'chief_accountant', 'cash_manager'];

/** Менеджер кассы считает слепо (M-28): наличные на закрытии смены он не видит, пока не записал снятие. Учредитель и гл. бухгалтер видят всегда. */
const blindCount = (args: QueryArgs): SQL => (args.ctx.actor.role === 'cash_manager' ? sql`true` : sql`false`);

/**
 * По отчёту дня точки: когда сдана смена, наличные на закрытии (пересчёт последней смены), снято (подтверждённые снятия за этот день),
 * остаток после снятия («оставлено на размен»), «к снятию» — пока ничего не снято.
 */
function base(args: QueryArgs): SQL {
  const { from, to } = periodOf(args.filters.period);
  return sql`SELECT dr.id::text AS row_id, (dr.business_date::text || ':' || l.name) AS sort_key, l.name AS location, dr.business_date::text AS date,
      dr.submitted_at AS submitted_at, (CASE WHEN ${blindCount(args)} AND NOT EXISTS (SELECT 1 FROM money_docs bd WHERE bd.type = 'cash_pickup' AND bd.status IN ('awaiting_counterparty', 'done')
        AND bd.location_id = dr.location_id AND bd.created_at >= dr.submitted_at) THEN NULL ELSE cl.closing END) AS closing, coalesce(pk.picked, 0)::float8 AS picked, pk.by_name AS picked_by, pk.at AS picked_at
    FROM daily_reports dr JOIN locations l ON l.id = dr.location_id
    LEFT JOIN LATERAL (SELECT s.closing_count AS closing FROM shifts s WHERE s.report_id = dr.id AND s.status = 'submitted' ORDER BY s.opened_at DESC LIMIT 1) cl ON true
    LEFT JOIN LATERAL (SELECT sum(d.amount) AS picked, max(u.full_name) AS by_name, max(d.confirmed_at) AS at FROM money_docs d JOIN users u ON u.id = d.author_user_id
      WHERE d.type = 'cash_pickup' AND d.status = 'done' AND d.location_id = dr.location_id AND d.business_date = dr.business_date) pk ON true
    ${where([sql`dr.status IN ('submitted', 'checked', 'closed')`, ...locationConditions(args, sql`dr.location_id`), str(from) && sql`dr.business_date >= ${from}::date`,
      str(to) && sql`dr.business_date <= ${to}::date`])}`;
}

const toRow = (r: Record<string, unknown>): Row => {
  const closing = r.closing === null ? null : num(r.closing);
  const picked = num(r.picked) ?? 0;
  return { id: r.row_id, location: r.location, date: r.date, submittedAt: r.submitted_at ?? null, closing, picked: picked > 0 ? picked : null,
    pickedBy: r.picked_by ?? null, pickedAt: r.picked_at ?? null, left: picked > 0 && closing !== null ? closing - picked : null,
    toPick: picked === 0 && closing ? closing : null };
};

export const point_cash: ReportDefinition = {
  id: 'point_cash', titleKey: title('point_cash'), group: 'money', access: (actor) => ROLES.includes(actor.role), scope: moneyReportScope,
  columns: [col('location', 'text'), col('date', 'date'), col('submittedAt', 'datetime'), col('closing', 'money', { moneyKind: 'finance' }), col('left', 'money', { moneyKind: 'finance' }), col('picked', 'money', { moneyKind: 'finance' }),
    col('pickedBy', 'text'), col('pickedAt', 'datetime'), col('toPick', 'money', { moneyKind: 'finance' })],
  filters: [PERIOD, LOCATION],
  query: { page: (args) => sqlReport({ base, toRow }).page(args), count: (args) => sqlReport({ base, toRow }).count(args) },
};
