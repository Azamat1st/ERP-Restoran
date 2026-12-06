// «Долги между ИП» (M.3.11): кто за кого заплатил — сальдо по паре «заплатил ИП → должник ИП»; только учредитель и гл. бухгалтер.
import { sql } from 'drizzle-orm';
import { num } from '../queries/sql';
import { col, onlyRoles, title } from './common';
import { moneyQuery } from './moneySimple';
import { moneyReportScope } from './moneyPending';
import type { ReportDefinition } from '../types';

export const inter_entity_debts: ReportDefinition = {
  id: 'inter_entity_debts', titleKey: title('inter_entity_debts'), group: 'debts', access: onlyRoles('admin', 'chief_accountant'), scope: moneyReportScope,
  columns: [col('payer', 'text'), col('debtor', 'text'), col('amount', 'money', { moneyKind: 'finance', totals: true })],
  filters: [],
  query: moneyQuery(() => sql`SELECT (d.payer_legal_entity_id::text || ':' || d.debtor_legal_entity_id::text) AS row_id, (p.name || ':' || t.name) AS sort_key,
      p.name AS payer, t.name AS debtor, sum(d.amount_delta)::float8 AS amount
    FROM inter_entity_debts d JOIN legal_entities p ON p.id = d.payer_legal_entity_id JOIN legal_entities t ON t.id = d.debtor_legal_entity_id
    GROUP BY d.payer_legal_entity_id, d.debtor_legal_entity_id, p.name, t.name HAVING sum(d.amount_delta) <> 0`,
  (r) => ({ id: r.row_id, payer: r.payer, debtor: r.debtor, amount: num(r.amount) }), ['amount']),
};
