import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import { OFFLINE_DELAY_MINUTES } from '@/domain/ledger';
import { DOC_TYPES } from '@/domain/platform/types';
import { iso, num, str, where } from '../queries/sql';
import type { FilterValues, QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { intervalBounds } from '../zonedTime';
import { adminOnly, col, filter, flagsCol, LOCATION, noScope, PERSON, PRODUCT, qtyCol, REVISED_SQL, title } from './common';

/** Время записи по телефону: часы в момент отправки (D03), иначе время создания на телефоне. */
const SENT_AT = sql`coalesce((SELECT (e.data->>'clientSentAt')::timestamptz FROM document_events e WHERE e.document_id = d.id AND e.kind = 'created' LIMIT 1),
  d.client_created_at)`;

/**
 * Метки журнала (§3, §12; подписи reports.flag.*). «Исправлено» — только ревизии после проведения: завершённая инвентаризация пишет
 * посчитанные строки ревизией 2 (таск 10), это не исправление.
 */
function flagSql(clockSkewMinutes: number): Record<string, SQL> {
  return {
    offline: sql`(${SENT_AT} - d.client_created_at) > make_interval(mins => ${OFFLINE_DELAY_MINUTES}::int)`,
    clockSkew: sql`abs(extract(epoch FROM (${SENT_AT} - d.created_at))) > ${clockSkewMinutes}::int * 60`,
    photoNotCamera: sql`d.photo_flag IN ('far', 'unknown')`,
    byAdmin: sql`d.performed_by_admin`,
    notBlind: sql`(d.type = 'receipt' AND d.is_blind = false)`,
    unsigned: sql`d.carrier_unsigned_reason IS NOT NULL`,
    cancelled: sql`d.status = 'cancelled'`,
    revised: REVISED_SQL,
  };
}
export const JOURNAL_FLAGS = ['offline', 'clockSkew', 'photoNotCamera', 'byAdmin', 'notBlind', 'unsigned', 'cancelled', 'revised'] as const;

type Range = { from: string; to: string };
const range = (v: unknown) => (v && typeof v === 'object' ? (v as Range) : null);

/** «с — по» (§3, R19): без смещения — настенное время пояса бизнеса, не пояса сессии базы; «по 11:40» включает 11:40:27. */
function intervalSql(f: FilterValues, timeZone: string, at: SQL = sql`d.created_at`): SQL | null {
  const interval = range(f.interval);
  const b = interval && intervalBounds(interval, timeZone);
  if (!b) return null;
  return sql`${at} >= ${b.from.toISOString()}::timestamptz AND ${at} ${b.toExclusive ? sql`<` : sql`<=`} ${b.to.toISOString()}::timestamptz`;
}

function conditions(f: FilterValues, flags: Record<string, SQL>, timeZone: string): (SQL | '' | null | false | undefined)[] {
  const person = str(f.person);
  const flag = str(f.flag);
  return [
    intervalSql(f, timeZone),
    str(f.location) && sql`d.location_id = ${f.location}::uuid`,
    str(f.product) && sql`dl.product_id = ${f.product}::uuid`,
    person && sql`(d.author_user_id = ${person}::uuid OR d.worker_id = ${person}::uuid OR dl.worker_id = ${person}::uuid OR d.carrier_worker_id = ${person}::uuid)`,
    str(f.docType) && sql`d.type = ${f.docType}`,
    flag !== null && flags[flag] !== undefined && flags[flag],
  ];
}

const FROM = sql`FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision`;

/** Ключ страницы — (время, документ, строка): новые сверху, по индексу времени документов; курсор — текст времени Postgres без потери микросекунд. */
function keyset(after: [string, string] | null): SQL | null {
  if (!after) return null;
  const [ts, rest] = after;
  const [doc, line] = rest.split('|');
  return sql`d.created_at <= ${ts}::timestamptz AND (d.created_at < ${ts}::timestamptz OR (d.created_at = ${ts}::timestamptz
    AND (d.id < ${doc}::uuid OR (d.id = ${doc}::uuid AND dl.line_no > ${Number(line)}::int))))`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, documentId: r.document_id, at: iso(r.created_at), docType: r.type,
  number: num(r.number), location: r.location, route: r.route || null, product: r.product, unit: r.unit, qty: num(r.qty), pieces: num(r.pieces),
  author: r.author, worker: r.worker ?? null, carrier: r.carrier ?? null, device: r.device_id ?? null, amount: num(r.amount), flags: Array.isArray(r.flags) ? r.flags : [] });

/** Источник «деньги» — события денежных документов владельца (money_doc_events); ключ страницы — (время, id события). */
export const JOURNAL_SOURCES = ['documents', 'money'] as const;
const isMoneySource = (f: FilterValues) => str(f.source) === 'money';
const AT = sql`e.at`;

function moneyConditions(f: FilterValues, timeZone: string): (SQL | '' | null | false | undefined)[] {
  const person = str(f.person);
  return [
    intervalSql(f, timeZone, AT),
    str(f.location) && sql`md.location_id = ${f.location}::uuid`,
    person && sql`e.actor_user_id = ${person}::uuid`,
    str(f.docType) && sql`md.type = ${f.docType}`,
    // метки журнала документов к денежным событиям не относятся: фильтр по метке даёт пустую выдачу, кроме «отменён»
    str(f.flag) && (str(f.flag) === 'cancelled' ? sql`e.kind = 'cancelled'` : sql`false`),
  ];
}

const MONEY_FROM = sql`FROM money_doc_events e JOIN money_docs md ON md.id = e.doc_id`;

async function moneyPage(args: Parameters<ReportQuery['page']>[0], timeZone: string) {
  const { after, limit, filters } = args;
  const keyset = after ? (() => { const [ts, id] = [after[0], Number(after[1].split('|')[0])];
    return sql`e.at <= ${ts}::timestamptz AND (e.at < ${ts}::timestamptz OR (e.at = ${ts}::timestamptz AND e.id < ${id}::bigint))`; })() : null;
  const res = await getDb().execute<Record<string, unknown>>(sql`SELECT e.id::text AS row_id, md.id::text AS document_id, e.at AS created_at, e.at::text AS ts,
      md.type, md.number, l.name AS location,
      concat_ws(' ', e.kind, CASE WHEN e.to_status IS NOT NULL THEN concat('(', coalesce(e.from_status, '—'), ' → ', e.to_status, ')') END) AS route,
      e.reason AS product, u.full_name AS author, md.amount::float8 AS amount,
      CASE WHEN e.kind = 'cancelled' THEN ARRAY['cancelled'] ELSE ARRAY[]::text[] END AS flags
    ${MONEY_FROM} LEFT JOIN locations l ON l.id = md.location_id LEFT JOIN users u ON u.id = e.actor_user_id
    ${where([...moneyConditions(filters, timeZone), keyset])}
    ORDER BY e.at DESC, e.id DESC LIMIT ${limit}`);
  return { rows: res.rows.map(toRow), keys: res.rows.map((r): [string, string] => [String(r.ts), `${String(r.row_id)}|0`]) };
}

const query: ReportQuery = {
  async page(args) {
    const { after, limit, filters } = args;
    if (isMoneySource(filters)) return moneyPage(args, (await getSettings()).timezone);
    const settings = await getSettings();
    const flags = flagSql(settings.thresholds.clockSkewFlagMinutes);
    const flagList = sql.join(Object.entries(flags).map(([id, cond]) => sql`CASE WHEN ${cond} THEN ${id} END`), sql`, `);
    const res = await getDb().execute<Record<string, unknown>>(sql`SELECT dl.id::text AS row_id, d.id::text AS document_id, d.created_at,
        d.created_at::text AS ts, dl.line_no, d.type, d.number, l.name AS location,
        nullif(concat_ws(' → ', CASE d.type WHEN 'purchase' THEN sp.name WHEN 'transfer' THEN coalesce(fl.name, l.name)
          WHEN 'supplier_return' THEN coalesce(fl.name, l.name) ELSE fl.name END,
          CASE d.type WHEN 'supplier_return' THEN sp.name ELSE tl.name END), '') AS route,
        p.name AS product, p.base_unit AS unit, (dl.qty * coalesce(dl.direction, 1))::float8 AS qty, dl.pieces, u.full_name AS author,
        coalesce(lw.full_name, dw.full_name) AS worker, coalesce(cw.full_name, d.carrier_text, d.carrier_unsigned_reason) AS carrier, d.device_id,
        array_remove(ARRAY[${flagList}]::text[], NULL) AS flags
      ${FROM} JOIN locations l ON l.id = d.location_id JOIN products p ON p.id = dl.product_id JOIN users u ON u.id = d.author_user_id
      LEFT JOIN locations fl ON fl.id = d.from_location_id LEFT JOIN locations tl ON tl.id = d.to_location_id
      LEFT JOIN suppliers sp ON sp.id = d.supplier_id LEFT JOIN workers lw ON lw.id = dl.worker_id LEFT JOIN workers dw ON dw.id = d.worker_id
      LEFT JOIN workers cw ON cw.id = d.carrier_worker_id
      ${where([...conditions(filters, flags, settings.timezone), keyset(after)])}
      ORDER BY d.created_at DESC, d.id DESC, dl.line_no ASC LIMIT ${limit}`);
    return { rows: res.rows.map(toRow), keys: res.rows.map((r): [string, string] => [String(r.ts), `${String(r.document_id)}|${String(r.line_no)}`]) };
  },
  async count({ filters }) {
    const settings = await getSettings();
    if (isMoneySource(filters)) {
      const m = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n ${MONEY_FROM} ${where(moneyConditions(filters, settings.timezone))}`);
      return Number(m.rows[0]?.n ?? 0);
    }
    const flags = flagSql(settings.thresholds.clockSkewFlagMinutes);
    const res = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n ${FROM} ${where(conditions(filters, flags, settings.timezone))}`);
    return Number(res.rows[0]?.n ?? 0);
  },
};

/** Сколько строк покажет журнал с этими (уже разобранными) фильтрами — плитка панели «выполнил админ» считает ровно их. */
export const countJournalRows = (ctx: QueryArgs['ctx'], filters: FilterValues) => query.count({ ctx, filters, scope: null });

/** Журнал операций (§12, истории 83, 85): строка на строку документа; время с секундами в поясе бизнеса; 50 строк с подгрузкой. */
export const journal: ReportDefinition = {
  id: 'journal', titleKey: title('journal'), access: adminOnly, scope: noScope,
  columns: [col('at', 'datetime', { seconds: true }), col('docType', 'status', { enumKey: 'common.docType' }), col('number', 'number'),
    col('location', 'text'), col('route', 'text'), col('product', 'text'), qtyCol('qty'), col('pieces', 'number'), col('author', 'text'),
    col('worker', 'text'), col('carrier', 'text'), col('device', 'text', { shortCode: true }),
    col('amount', 'money', { moneyKind: 'finance' }), flagsCol()],
  // interval — ISO-8601: без смещения (поля «с / по», ссылки «Показать в журнале» interval_from / interval_to) — время пояса бизнеса.
  filters: [filter('interval', 'datetimeRange'), LOCATION, PRODUCT, PERSON, filter('docType', 'docType', { options: DOC_TYPES, enumKey: 'common.docType' }),
    filter('flag', 'status', { options: JOURNAL_FLAGS, enumKey: 'reports.flag' }),
    filter('source', 'status', { options: JOURNAL_SOURCES, enumKey: 'reports.source' })],
  query,
};
