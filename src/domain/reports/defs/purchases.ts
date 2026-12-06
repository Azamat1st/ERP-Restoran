import { inLocalDaysSql, localDayTextSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import type { Settings } from '@/domain/catalog/types';
import { OFFLINE_DELAY_MINUTES } from '@/domain/ledger/view';
import { DOC_STATUSES } from '@/domain/platform/types';
import { contains, iso, num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery, Row } from '../types';
import { adminOnly, col, filter, flagsCol, LOCATION, noScope, PERIOD, PERSON, REVISED_SQL, SEARCH, statusFilter, SUPPLIER, title } from './common';
import { toLocationSql } from '@/domain/ledger/access';
import { livePurchaseSql, purchasePaymentSql } from '@/domain/payables';
import { promisedDateSql } from '@/domain/purchasing/delaySql';

/** Метки закупки (§12, подписи reports.flag.*) и их условия в SQL. */
const FLAG_SQL: Record<string, SQL> = {
  withoutTask: sql`d.without_task`,
  noReceipt: sql`d.no_receipt`,
  totalMismatch: sql`d.total_mismatch_reason IS NOT NULL`,
  photoNotCamera: sql`d.photo_flag IN ('far', 'unknown')`,
  duplicate: sql`EXISTS (SELECT 1 FROM alerts a WHERE a.document_id = d.id AND a.type = 'purchase_duplicate')`,
  offline: sql`(SELECT (e.data->>'clientSentAt')::timestamptz FROM document_events e WHERE e.document_id = d.id AND e.kind = 'created' LIMIT 1)
    - d.client_created_at > make_interval(mins => ${OFFLINE_DELAY_MINUTES}::int)`,
  byAdmin: sql`d.performed_by_admin`,
  cancelled: sql`d.status = 'cancelled'`,
  revised: REVISED_SQL,
  // «Требуется сверка» (В8): условие — в purchasePaymentSql (алиас pp в purchasesBase); вычисляется, кнопкой не снимается.
  needsReconcile: sql`coalesce(pp.needs_reconcile, false)`,
  deliveryShifted: sql`EXISTS (SELECT 1 FROM delivery_delays ds_dd WHERE ds_dd.document_id = d.id)`,
};
export const PURCHASE_FLAGS = Object.keys(FLAG_SQL);
const FLAG = filter('flag', 'status', { labelKey: 'reports.col.flags', options: PURCHASE_FLAGS, enumKey: 'reports.flag' });

/** Новые сверху: движок сортирует sort_key по возрастанию. */
export const newestFirst = (column: SQL) => sql`lpad((9999999999999 - floor(extract(epoch FROM ${column}) * 1000))::bigint::text, 13, '0')`;
const range = (v: unknown) => (v && typeof v === 'object' ? (v as { from: string; to: string }) : null);

/** Запрос, которому нужны настройки (часовой пояс бизнеса, пороги). */
export function settingsReport(spec: { base: (args: QueryArgs, s: Settings) => SQL; toRow: (r: Record<string, unknown>) => Row; withTotals?: boolean;
  /** Ещё итоги: ключ строки → колонка базы (деньги). */
  extraTotals?: Record<string, string> }): ReportQuery {
  const extra = Object.entries(spec.extraTotals ?? {});
  const q = async () => { const s = await getSettings(); return { s, report: sqlReport({ base: (a) => spec.base(a, s), toRow: spec.toRow }) }; };
  return {
    page: async (args) => (await q()).report.page(args),
    count: async (args) => (await q()).report.count(args),
    ...(spec.withTotals ? { totals: async (args: QueryArgs) => {
      const { s } = await q();
      const more = extra.map(([key, column]) => sql`, sum(q.${sql.raw(column)})::float8 AS ${sql.raw(`x_${key}`)}`);
      const res = await getDb().execute(sql`SELECT coalesce(sum(q.sum), 0)::float8 AS sum, sum(q.receipt_total)::float8 AS receipt_total ${sql.join(more, sql``)} FROM (${spec.base(args, s)}) q`);
      const r = (res.rows as Record<string, unknown>[])[0] ?? {};
      return { sum: num(r.sum), receiptTotal: num(r.receipt_total), ...Object.fromEntries(extra.map(([key]) => [key, num(r[`x_${key}`])])) };
    } } : {}),
  };
}

/**
 * Сумма закупки — одно правило на журнал закупок и отчёт за период: Σ round(количество × цена) по строкам действующей ревизии.
 * Скалярный подзапрос к документу `alias` (алиасы `psum_`); цены нет — строка даёт 0.
 */
export const purchaseSumSql = (alias = 'd'): SQL => {
  const d = sql.raw(alias.replace(/[^a-z0-9_]/gi, ''));
  return sql`(SELECT coalesce(sum(round(psum_dl.qty * coalesce(psum_dl.price_per_unit, 0))), 0) FROM document_lines psum_dl
    WHERE psum_dl.document_id = ${d}.id AND psum_dl.revision = ${d}.current_revision)`;
};

/** Метки без «Требуется сверка»: ей нужна оплата закупки (LATERAL `pp`), которую «Мои закупки» не считают. */
const FLAGS_WITHOUT_PAYMENT: Record<string, SQL> = Object.fromEntries(Object.entries(FLAG_SQL).filter(([id]) => id !== 'needsReconcile'));

/**
 * Закупки по фильтрам; authorUserId — область «Мои закупки» (фильтр обязателен в самом запросе).
 * `payment: false` — без «Итог / Оплачено / Остаток» и метки сверки: LATERAL `purchasePaymentSql` не считается (колонки `pay_*` пусты).
 */
export function purchasesBase({ filters: f, scope }: QueryArgs, s: Settings, opts: { payment: boolean } = { payment: true }): SQL {
  const period = range(f.period);
  const flagSql = opts.payment ? FLAG_SQL : FLAGS_WITHOUT_PAYMENT;
  const flag = str(f.flag);
  const lines = sql`FROM document_lines dl WHERE dl.document_id = d.id AND dl.revision = d.current_revision`;
  const flags = sql.join(Object.entries(flagSql).map(([id, cond]) => sql`CASE WHEN ${cond} THEN ${id} END`), sql`, `);
  const pay = opts.payment
    ? sql`pp.total::float8 AS pay_total, pp.paid::float8 AS pay_paid, pp.remaining::float8 AS pay_remaining`
    : sql`NULL::float8 AS pay_total, NULL::float8 AS pay_paid, NULL::float8 AS pay_remaining`;
  return sql`
    SELECT d.id::text AS row_id, ${newestFirst(sql`d.created_at`)} AS sort_key, ${localDayTextSql(sql`d.created_at`, s.timezone)} AS day,
      d.created_at, d.number, d.kind, u.full_name AS purchaser, sp.name AS supplier, l.name AS to_name, d.status, d.receipt_total::float8 AS receipt_total,
      (SELECT count(*) ${lines})::int AS line_count, ${purchaseSumSql('d')}::float8 AS sum,
      array_remove(ARRAY[${flags}]::text[], NULL) AS flags,
      ${pay}, ${promisedDateSql(sql`d.id`)} AS promised
    FROM documents d LEFT JOIN users u ON u.id = d.author_user_id LEFT JOIN suppliers sp ON sp.id = d.supplier_id
    LEFT JOIN locations l ON l.id = ${toLocationSql('d')}
    ${opts.payment ? sql`LEFT JOIN LATERAL ${purchasePaymentSql(sql`d.id`)} pp ON true` : sql``}
    ${where([
      sql`d.type = 'purchase'`,
      scope?.authorUserId && sql`d.author_user_id = ${scope.authorUserId}::uuid`,
      period && inLocalDaysSql(sql`d.created_at`, period, s.timezone),
      str(f.location) && sql`${toLocationSql('d')} = ${f.location}::uuid`,
      str(f.supplier) && sql`d.supplier_id = ${f.supplier}::uuid`,
      str(f.person) && sql`d.author_user_id = ${f.person}::uuid`,
      str(f.status) && sql`d.status = ${f.status}`,
      flag && flagSql[flag] && flagSql[flag],
      advanceCondition(f.advance),
      searchCondition(f.search),
    ])}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Скрытый фильтр «Закупки по выдаче» (ссылка «N закупок»): закупки, привязанные к выдаче; не id — ни одной строки. */
function advanceCondition(value: unknown): SQL | null {
  const id = str(value);
  if (!id) return null;
  if (!UUID_RE.test(id)) return sql`false`;
  return sql`EXISTS (SELECT 1 FROM advance_links pa_l WHERE pa_l.kind = 'purchase' AND pa_l.ref_id = d.id AND pa_l.advance_id = ${id}::uuid) AND ${livePurchaseSql('d')}`;
}

/**
 * Поиск (R35): часть номера накладной (регистр, пробелы и дефисы не важны), часть названия товара в строках текущей ревизии,
 * наш номер целиком (ввод из одних цифр). Пустой ввод условия не добавляет. Алиасы — `ps_`.
 */
function searchCondition(value: unknown): SQL | null {
  const text = str(value)?.trim();
  if (!text) return null;
  const norm = text.toLowerCase().replace(/[\s-]+/g, '');
  const any = [
    norm && sql`position(${norm} in regexp_replace(lower(coalesce(d.invoice_number, '')), '[[:space:]-]+', '', 'g')) > 0`,
    sql`EXISTS (SELECT 1 FROM document_lines ps_dl JOIN products ps_p ON ps_p.id = ps_dl.product_id
      WHERE ps_dl.document_id = d.id AND ps_dl.revision = d.current_revision AND ps_p.name ILIKE ${contains(text)})`,
    /^\d+$/.test(text) && sql`d.number::text = ${text}`,
  ].filter((c): c is SQL => Boolean(c));
  return sql`(${sql.join(any, sql` OR `)})`;
}

/** Фильтр по выдаче подотчёта: только из ссылки «N закупок», на экране его нет. */
export const ADVANCE_FILTER = filter('advance', 'text', { hidden: true });

export const purchaseRow = (dateAs: 'date' | 'datetime') => (r: Record<string, unknown>): Row => ({
  id: r.row_id, documentId: r.row_id, date: dateAs === 'date' ? r.day : iso(r.created_at), number: num(r.number), kind: r.kind, purchaser: r.purchaser,
  supplier: r.supplier, to: r.to_name, lineCount: num(r.line_count), sum: num(r.sum), receiptTotal: num(r.receipt_total), status: r.status,
  flags: Array.isArray(r.flags) ? r.flags : [],
});

/** Закупки (§12): все закупки с метками и фильтром по метке. */
export const purchases: ReportDefinition = {
  id: 'purchases', titleKey: title('purchases'), access: adminOnly, scope: noScope,
  columns: [col('date', 'date'), col('number', 'number'), col('kind', 'status', { enumKey: 'common.docKind' }), col('purchaser', 'text'),
    col('supplier', 'text'), col('to', 'text'), col('lineCount', 'number'), col('sum', 'money', { totals: true }),
    col('receiptTotal', 'money', { totals: true }),
    // Итог / Оплачено / Остаток (R36): деньги расчётов — finance, отчёт открыт только учредителю и гл. бухгалтеру.
    col('total', 'money', { labelKey: 'reports.col.payTotal', moneyKind: 'finance', totals: true }), col('paid', 'money', { labelKey: 'reports.col.payPaid', moneyKind: 'finance', totals: true }),
    col('remaining', 'money', { labelKey: 'reports.col.payRemaining', moneyKind: 'finance', totals: true }), col('promised', 'date'),
    col('status', 'status', { enumKey: 'common.docStatus' }), flagsCol()],
  filters: [SEARCH, PERIOD, LOCATION, SUPPLIER, PERSON, statusFilter(DOC_STATUSES, 'common.docStatus'), FLAG, ADVANCE_FILTER],
  query: settingsReport({ base: purchasesBase, withTotals: true, extraTotals: { total: 'pay_total', paid: 'pay_paid', remaining: 'pay_remaining' },
    toRow: (r) => ({ ...purchaseRow('date')(r), total: num(r.pay_total), paid: num(r.pay_paid), remaining: num(r.pay_remaining), promised: r.promised ?? null }) }),
};
