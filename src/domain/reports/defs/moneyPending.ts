// Определения денежных отчётов второго круга: доступ, область и группа объявлены заранее (M.3.11), колонок и запроса пока нет —
// отчёт без `query` отвечает NOT_FOUND и в списке не показывается. Таск-владелец строит `defs/<reportId>.ts` и убирает свой
// id отсюда (в registry.ts его определение встаёт вместо заготовки).
import type { Actor, Role } from '@/domain/platform/types';
import { moneyScope } from '@/domain/money/scope';
import type { ReportDefinition, ReportGroup, ReportId, ReportScope } from '../types';
import { title } from './common';

/** Область денежного отчёта из `moneyScope` (`ownLocationScope` новым ролям не подходит — М.3.8). */
export function moneyReportScope(actor: Actor): ReportScope | null {
  const scope = moneyScope(actor);
  if (!scope) return { locationIds: [] };
  if ('all' in scope) return null;
  if ('locationIds' in scope) return actor.role === 'point_manager' && actor.locationId ? { locationId: actor.locationId } : { locationIds: scope.locationIds };
  if ('legalEntityIds' in scope) return { legalEntityIds: scope.legalEntityIds };
  return { authorUserId: scope.ownAdvance };
}

const CH: Role = 'chief_accountant', IP: Role = 'ip_accountant', PM: Role = 'point_manager', CM: Role = 'cash_manager', PU: Role = 'purchaser';
const CEX: Role = 'cex_receiver', WH: Role = 'warehouse_receiver';
const PENDING: { id: ReportId; group: ReportGroup; roles: Role[] }[] = [
  { id: 'daily_reports', group: 'money', roles: [CH, PM] },
  { id: 'cash_book', group: 'money', roles: [CH, PM, CM] },
  { id: 'cash_transfers', group: 'money', roles: [CH, PM, CM] },
  { id: 'point_cash', group: 'money', roles: [CH, CM] },
  { id: 'money_flow', group: 'money', roles: [CH, IP] },
  { id: 'pnl', group: 'money', roles: [CH] },
  { id: 'incomes', group: 'money', roles: [CH, PM, IP] },
  { id: 'expenses', group: 'money', roles: [CH, PM, IP] },
  { id: 'rent', group: 'money', roles: [CH] },
  { id: 'bank_lines', group: 'money', roles: [CH, IP] },
  { id: 'card_reconciliation', group: 'money', roles: [CH, IP] },
  { id: 'founder_payouts', group: 'money', roles: [CH] },
  { id: 'cash_discrepancies', group: 'money', roles: [CH, PM] },
  { id: 'locations_compare', group: 'money', roles: [CH] },
  { id: 'supplier_debts', group: 'debts', roles: [CH, PU, PM] },
  { id: 'inter_entity_debts', group: 'debts', roles: [CH] },
  { id: 'payment_requests', group: 'debts', roles: [CH, IP, PM, PU] },
  { id: 'advances', group: 'debts', roles: [CH, PU] },
  { id: 'payroll_fot', group: 'payroll', roles: [CH] },
  { id: 'payroll_payouts', group: 'payroll', roles: [CH, IP, PM] },
  { id: 'employee_debts', group: 'payroll', roles: [CH, PM] },
  { id: 'official_pay_register', group: 'payroll', roles: [CH, IP] },
  { id: 'location_daily', group: 'goods', roles: [CH, PM, CEX, WH] },
  { id: 'supplier_receipts', group: 'goods', roles: [CH, PM, CEX, WH] },
];

/** Заготовки определений; управляющий и приёмщики видят свою точку, менеджер кассы — обслуживаемые, бух. по ИП — свои ИП. */
export const MONEY_PENDING_REPORTS = Object.fromEntries(PENDING.map(({ id, group, roles }): [ReportId, ReportDefinition] => [id, {
  id, titleKey: title(id), group, columns: [], filters: [], listed: () => false,
  access: (actor) => actor.role === 'admin' || roles.includes(actor.role),
  scope: (actor) => (actor.locationId && (actor.role === PM || actor.role === CEX || actor.role === WH) ? { locationId: actor.locationId } : moneyReportScope(actor)),
}])) as Partial<Record<ReportId, ReportDefinition>>;
