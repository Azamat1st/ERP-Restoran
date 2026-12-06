// «ФОТ» (M.3.11): по месяцам и ИП — официальная часть из действующего файла 1С (на карту, НДФЛ, взносы) и выплачено по ведомости; гл. бухгалтер и учредитель.
import { sql } from 'drizzle-orm';
import { latestOfficialFileSql } from '@/domain/payroll';
import { num } from '../queries/sql';
import { col, onlyRoles, title } from './common';
import { moneyQuery } from './moneySimple';
import { moneyReportScope } from './moneyPending';
import type { ReportDefinition } from '../types';

export const payroll_fot: ReportDefinition = {
  id: 'payroll_fot', titleKey: title('payroll_fot'), group: 'payroll', access: onlyRoles('admin', 'chief_accountant'), scope: moneyReportScope,
  columns: [col('month', 'text'), col('legalEntity', 'text'), col('card', 'money', { moneyKind: 'finance', totals: true }), col('ndfl', 'money', { moneyKind: 'finance', totals: true }),
    col('contributions', 'money', { moneyKind: 'finance', totals: true }), col('paid', 'money', { moneyKind: 'finance', totals: true })],
  filters: [],
  query: moneyQuery(() => sql`SELECT (o.month || ':' || o.legal_entity_id::text) AS row_id, (o.month || ':' || le.name) AS sort_key, o.month, le.name AS legal_entity,
      o.card::float8 AS card, o.ndfl::float8 AS ndfl, o.contributions::float8 AS contributions,
      coalesce((SELECT sum(p.amount) FROM payroll_payouts p WHERE p.month = o.month AND p.legal_entity_id = o.legal_entity_id AND p.status = 'active'), 0)::float8 AS paid
    FROM (SELECT r.month, r.legal_entity_id, sum(r.card_amount) AS card, sum(r.ndfl) AS ndfl, sum(r.contributions) AS contributions
      FROM official_pay_rows r WHERE ${latestOfficialFileSql('r')} GROUP BY r.month, r.legal_entity_id) o JOIN legal_entities le ON le.id = o.legal_entity_id`,
  (r) => ({ id: r.row_id, month: r.month, legalEntity: r.legal_entity, card: num(r.card), ndfl: num(r.ndfl), contributions: num(r.contributions), paid: num(r.paid) }),
  ['card', 'ndfl', 'contributions', 'paid']),
};
