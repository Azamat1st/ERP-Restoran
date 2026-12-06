// «Долги сотрудников» (M.3.11): сальдо книги долгов по сотрудникам; управляющий — сотрудники своей точки (последнее назначение).
import { sql } from 'drizzle-orm';
import { num, where } from '../queries/sql';
import { col, title } from './common';
import { locationConditions } from './locationScope';
import { moneyQuery } from './moneySimple';
import { moneyReportScope } from './moneyPending';
import type { ReportDefinition } from '../types';

export const employee_debts: ReportDefinition = {
  id: 'employee_debts', titleKey: title('employee_debts'), group: 'payroll', access: (actor) => ['admin', 'chief_accountant', 'point_manager'].includes(actor.role), scope: moneyReportScope,
  columns: [col('fullName', 'text'), col('location', 'text', { emptyKey: 'reports.noLocation' }), col('amount', 'money', { moneyKind: 'finance', totals: true })],
  filters: [],
  query: moneyQuery((args) => sql`SELECT x.employee_id::text AS row_id, x.full_name AS sort_key, x.full_name, x.location, x.amount FROM (
      SELECT e.id AS employee_id, e.full_name, l.name AS location, l.id AS location_id, sum(de.amount_delta)::float8 AS amount
      FROM employee_debt_entries de JOIN employees e ON e.id = de.employee_id
      LEFT JOIN LATERAL (SELECT a.location_id FROM employee_assignments a WHERE a.employee_id = e.id AND a.cancels_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM employee_assignments c WHERE c.cancels_id = a.id) ORDER BY a.from_month DESC, a.created_at DESC LIMIT 1) asg ON true
      LEFT JOIN locations l ON l.id = asg.location_id
      GROUP BY e.id, e.full_name, l.name, l.id HAVING sum(de.amount_delta) <> 0) x
    ${where(locationConditions(args, sql`x.location_id`))}`,
  (r) => ({ id: r.row_id, fullName: r.full_name, location: r.location ?? null, amount: num(r.amount) }), ['amount']),
};
