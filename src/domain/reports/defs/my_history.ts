import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { isBlindFor } from '@/domain/ledger/access';
import { withTx } from '@/domain/platform';
import { type Actor, type DocStatus, type DocType, DOC_TYPES } from '@/domain/platform/types';
import { recountWindowFor } from '@/domain/receiving/window';
import { iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportScope, Row } from '../types';
import { col, filter, flagsCol, PERIOD, title } from './common';
import { newestFirst } from './purchases';
import { docLink } from './receipts';
import { periodSql } from './requests';

/** Без области — пусто: чужие документы не уходят ни при каком сбое области. */
const NOBODY = '00000000-0000-0000-0000-000000000000';
/** Метки строки (подписи reports.flag.*). */
const FLAG_SQL: Record<string, SQL> = {
  byAdmin: sql`d.performed_by_admin`,
  notBlind: sql`d.type = 'receipt' AND d.is_blind = false`,
  unsigned: sql`d.carrier_unsigned_reason IS NOT NULL`,
  photoNotCamera: sql`d.photo_flag IN ('far', 'unknown')`,
  cancelled: sql`d.status = 'cancelled'`,
  revised: sql`d.current_revision > 1`,
};
/** Слепой вид (§9, D06): без ревизий и фото — метки, которые их выдают, принимающей стороне не показываются. */
const HIDDEN_WHEN_BLIND = ['revised', 'photoNotCamera'];

/** Где документ «свой»: точка — где, откуда или куда (как ledger.canSee); закупщик — автор. */
function scopeSql(scope: ReportScope | null): SQL {
  if (scope?.locationId) return sql`(d.location_id = ${scope.locationId}::uuid OR d.from_location_id = ${scope.locationId}::uuid OR d.to_location_id = ${scope.locationId}::uuid)`;
  return sql`d.author_user_id = ${scope?.authorUserId ?? NOBODY}::uuid`;
}

function historyBase({ filters: f, scope }: QueryArgs, s: Settings): SQL {
  const flags = sql.join(Object.entries(FLAG_SQL).map(([id, cond]) => sql`CASE WHEN ${cond} THEN ${id} END`), sql`, `);
  return sql`SELECT d.id::text AS row_id, ${newestFirst(sql`d.created_at`)} AS sort_key, d.created_at, d.type, d.number, d.status,
      d.location_id::text AS location_id, d.to_location_id::text AS to_location_id, d.author_user_id::text AS author_user_id, u.full_name AS author,
      coalesce(fl.name, CASE WHEN d.type <> 'supplier_return' THEN sp.name END) AS from_name,
      coalesce(tl.name, CASE WHEN d.type = 'supplier_return' THEN sp.name END) AS to_name,
      (SELECT count(*) FROM document_lines dl WHERE dl.document_id = d.id AND dl.revision = d.current_revision)::int AS line_count,
      array_remove(ARRAY[${flags}]::text[], NULL) AS flags
    FROM documents d LEFT JOIN users u ON u.id = d.author_user_id LEFT JOIN suppliers sp ON sp.id = d.supplier_id
    LEFT JOIN locations fl ON fl.id = coalesce(d.from_location_id, CASE WHEN d.type IN ('transfer', 'supplier_return', 'issue', 'write_off') THEN d.location_id END)
    LEFT JOIN locations tl ON tl.id = coalesce(d.to_location_id, CASE WHEN d.type IN ('purchase', 'receipt', 'output') THEN d.location_id END)
    ${where([scopeSql(scope), periodSql(f, sql`d.created_at`, s), str(f.docType) && sql`d.type = ${f.docType}`])}`;
}

const route = (from: unknown, to: unknown) => (from || to ? `${from ? String(from) : '—'} → ${to ? String(to) : '—'}` : null);
const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, documentId: r.row_id, at: iso(r.created_at), docType: r.type, number: num(r.number),
  doc: docLink(r.row_id, r.number), route: route(r.from_name, r.to_name), lineCount: num(r.line_count), status: r.status, author: r.author,
  flags: Array.isArray(r.flags) ? r.flags : [],
  _doc: { id: String(r.row_id), type: r.type as DocType, status: r.status as DocStatus, locationId: String(r.location_id),
    toLocationId: (r.to_location_id as string | null) ?? null, authorUserId: String(r.author_user_id) } });

/** Непринятый входящий (и принятый, пока открыто окно пересчёта) у принимающей стороны — слепой: blind = true, без меток ревизий и фото. */
async function markBlind(rows: Row[], { ctx }: QueryArgs): Promise<Row[]> {
  // По очереди: один клиент транзакции не принимает параллельных запросов (pg предупреждает, pg@9 это убирает).
  return withTx(async (tx) => {
    const out: Row[] = [];
    for (const { _doc, ...row } of rows) {
      const doc = _doc as Parameters<typeof isBlindFor>[1] & { id: string };
      const blind = isBlindFor(ctx.actor, doc, await recountWindowFor(tx, doc, ctx.now));
      out.push(blind ? { ...row, blind, flags: (row.flags as string[]).filter((f) => !HIDDEN_WHEN_BLIND.includes(f)) } : { ...row, blind });
    }
    return out;
  });
}

const report = (s: Settings) => sqlReport({ base: (a) => historyBase(a, s), toRow, enrich: markBlind });

/** История сотрудника (§12): документы своей точки, у закупщика — свои; непринятые входящие — слепыми. */
export const my_history: ReportDefinition = {
  id: 'my_history', titleKey: title('my_history'), access: (actor: Actor) => actor.role !== 'admin',
  scope: (actor: Actor): ReportScope => (actor.role === 'purchaser' || !actor.locationId ? { authorUserId: actor.userId } : { locationId: actor.locationId }),
  columns: [col('at', 'datetime'), col('docType', 'status', { enumKey: 'common.docType' }), col('doc', 'link', { labelKey: 'reports.col.number' }),
    col('route', 'text'), col('lineCount', 'number'), col('status', 'status', { enumKey: 'common.docStatus' }), col('author', 'text'), flagsCol()],
  filters: [PERIOD, filter('docType', 'docType', { options: DOC_TYPES, enumKey: 'common.docType' })],
  query: {
    page: async (args) => report(await getSettings()).page(args),
    count: async (args) => {
      const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${historyBase(args, await getSettings())}) q`);
      return Number(res.rows[0]?.n ?? 0);
    },
  },
};
