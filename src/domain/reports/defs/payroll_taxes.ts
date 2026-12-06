// «Налоги и взносы с ФОТ» (R52, решение 8 части D+E): по ИП и месяцу начислено по файлу 1С против уплаченного со счёта и остаток к уплате.
import { type SQL, sql } from 'drizzle-orm';
import { officialTaxAccruedSql } from '@/domain/payroll';
import { contains, num, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, Row } from '../types';
import { col, filter, onlyRoles, PERIOD, title } from './common';
import { LIVE_ROW, rowDateSql } from './incomeExpenseSql';
import { moneyReportScope } from './moneyPending';
import { entityAuthorConditions, moneyQuery } from './moneySimple';

type Period = { from?: string | null; to?: string | null };
const periodOf = (v: unknown): Period => (v && typeof v === 'object' ? (v as Period) : {});
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Вид движения «Налоги с ФОТ» (`MONEY_FLOW_RULE`): его ставит решение по строке банка; расход со статьёй налога сюда не входит. */
const TAX_FLOW = 'tax_payroll';

/** «ИП»: id из ссылки — точно, текст из поиска — часть названия. */
function ipCondition(raw: unknown): SQL | null {
  const ip = str(raw);
  if (!ip) return null;
  return UUID_RE.test(ip) ? sql`le.id = ${ip}::uuid` : sql`le.name ILIKE ${contains(ip)}`;
}

/** Месяц строки пересекается с периодом фильтра. */
function periodConditions(raw: unknown): SQL[] {
  const { from, to } = periodOf(raw);
  const start = sql`to_date(t.month || '-01', 'YYYY-MM-DD')`;
  return [
    str(from) ? sql`(${start} + interval '1 month' - interval '1 day')::date >= ${from}::date` : null,
    str(to) ? sql`${start} <= ${to}::date` : null,
  ].filter((c): c is SQL => c !== null);
}

/**
 * Строка — ИП × месяц из месяцев начисления и уплаты. Начислено — правило владельца `payroll.officialTaxAccruedSql`, уплачено — живые движения
 * вида `tax_payroll` по месяцу дня строки. Остаток к уплате — нарастающим итогом по ИП, окно считается до фильтров периода и ИП;
 * область бухгалтера по ИП — в запросе (пусто — ноль строк). Новые месяцы сверху, затем имя ИП.
 */
function base(args: QueryArgs, timezone: string): SQL {
  return sql`WITH
    pt_ac AS (SELECT a.legal_entity_id, a.month, a.ndfl, a.contributions FROM ${officialTaxAccruedSql()} a),
    pt_pd AS (SELECT m.legal_entity_id, to_char(${rowDateSql(timezone)}, 'YYYY-MM') AS month, -sum(m.amount_delta) AS paid
      FROM money_movements m WHERE m.flow = ${TAX_FLOW} AND m.legal_entity_id IS NOT NULL AND ${LIVE_ROW} GROUP BY 1, 2),
    pt_k AS (SELECT legal_entity_id, month FROM pt_ac UNION SELECT legal_entity_id, month FROM pt_pd),
    t AS (SELECT k.legal_entity_id, k.month, coalesce(ac.ndfl, 0) AS ndfl, coalesce(ac.contributions, 0) AS contributions,
        coalesce(ac.ndfl, 0) + coalesce(ac.contributions, 0) AS accrued, coalesce(pd.paid, 0) AS paid,
        sum(coalesce(ac.ndfl, 0) + coalesce(ac.contributions, 0) - coalesce(pd.paid, 0)) OVER (PARTITION BY k.legal_entity_id ORDER BY k.month) AS to_pay
      FROM pt_k k LEFT JOIN pt_ac ac ON ac.legal_entity_id = k.legal_entity_id AND ac.month = k.month
        LEFT JOIN pt_pd pd ON pd.legal_entity_id = k.legal_entity_id AND pd.month = k.month)
    SELECT t.month || ':' || t.legal_entity_id::text AS row_id,
      lpad((999999 - replace(t.month, '-', '')::int)::text, 6, '0') || '|' || le.name AS sort_key,
      le.name AS legal_entity, to_char(to_date(t.month || '-01', 'YYYY-MM-DD'), 'MM.YYYY') AS month,
      t.ndfl::float8 AS ndfl, t.contributions::float8 AS contributions, t.accrued::float8 AS accrued, t.paid::float8 AS paid, t.to_pay::float8 AS to_pay
    FROM t JOIN legal_entities le ON le.id = t.legal_entity_id
    ${where([...entityAuthorConditions(args, sql`t.legal_entity_id`, null), ...periodConditions(args.filters.period), ipCondition(args.filters.ip)])}`;
}

const toRow = (r: Record<string, unknown>): Row => ({ id: r.row_id, legalEntity: r.legal_entity, month: r.month, ndfl: num(r.ndfl),
  contributions: num(r.contributions), accrued: num(r.accrued), paid: num(r.paid), toPay: num(r.to_pay) });

const finance = { moneyKind: 'finance' as const };
const total = { ...finance, totals: true };

export const payroll_taxes: ReportDefinition = {
  id: 'payroll_taxes', titleKey: title('payroll_taxes'), group: 'payroll', access: onlyRoles('admin', 'chief_accountant', 'ip_accountant'), scope: moneyReportScope,
  columns: [col('legalEntity', 'text'), col('month', 'text'), col('ndfl', 'money', total), col('contributions', 'money', total), col('accrued', 'money', total),
    col('paid', 'money', { ...total, labelKey: 'reports.col.taxPaid' }), col('toPay', 'money', finance)],
  filters: [PERIOD, filter('ip', 'text')],
  query: moneyQuery(base, toRow, ['ndfl', 'contributions', 'accrued', 'paid']),
};
