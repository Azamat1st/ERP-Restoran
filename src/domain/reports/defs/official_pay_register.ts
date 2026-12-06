import { type SQL, sql } from 'drizzle-orm';
import { moneyReportScope } from './moneyPending';
import { num, sqlReport, str, where } from '../queries/sql';
import type { QueryArgs, ReportDefinition, ReportQuery } from '../types';
import { col, filter, onlyRoles, title } from './common';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Реестр официальных выплат ИП за месяц (M-100): ФИО, сумма «на карту», ИП, месяц — из действующего файла 1С. Несопоставленные строки файла не идут.
 * Колонок про наличную часть и начисление здесь нет вовсе; бух. по ИП видит только свои ИП (область — в запросе, до страницы), без своих — пусто.
 */
function base({ filters: f, scope, ctx }: QueryArgs): SQL {
  const own = scope?.legalEntityIds ?? [];
  const isIp = ctx.actor.role === 'ip_accountant';
  const scoped = isIp ? (own.length === 0 ? sql`false` : sql`r.legal_entity_id IN (${sql.join(own.map((id) => sql`${id}::uuid`), sql`, `)})`) : undefined;
  const month = str(f.month);
  const ip = str(f.ip);
  return sql`SELECT r.id::text AS row_id, r.month || '|' || le.name || '|' || lpad(r.row_no::text, 6, '0') AS sort_key, e.full_name, le.name AS legal_entity, r.month, r.card_amount::float8 AS card
    FROM official_pay_rows r JOIN employees e ON e.id = r.employee_id JOIN legal_entities le ON le.id = r.legal_entity_id
    ${where([
      scoped || undefined,
      sql`r.file_id = (SELECT f.id FROM official_pay_files f WHERE f.legal_entity_id = r.legal_entity_id AND f.month = r.month ORDER BY f.created_at DESC, f.id DESC LIMIT 1)`,
      month && MONTH_RE.test(month) ? sql`r.month = ${month}` : undefined,
      ip && /^[0-9a-f-]{36}$/i.test(ip) ? sql`r.legal_entity_id = ${ip}::uuid` : undefined,
    ])}`;
}

const toRow = (r: Record<string, unknown>) => ({ id: r.row_id, fullName: r.full_name, legalEntity: r.legal_entity, month: r.month, sum: num(r.card) });
const query: ReportQuery = sqlReport({ base, toRow });

export const officialPayRegister: ReportDefinition = {
  id: 'official_pay_register', titleKey: title('official_pay_register'), group: 'payroll', access: onlyRoles('admin', 'chief_accountant', 'ip_accountant'),
  scope: (actor) => moneyReportScope(actor),
  columns: [col('fullName', 'text'), col('legalEntity', 'text'), col('month', 'text'), col('sum', 'money', { moneyKind: 'finance' })],
  filters: [filter('month', 'text'), filter('ip', 'text')],
  query,
};
