// Матрица прав §4 и M.5 — единственное место, где решается «можно ли». Экран только прячет кнопки.
import { STOCK_LOCATION_TYPES } from '@/domain/catalog/types';
import type { Actor, Role } from '@/domain/platform/types';
import type { Permission, PermissionScope } from './types';

/**
 * yes — везде; own — только точка учётки; stock — точки с остатком (`STOCK_LOCATION_TYPES`); resp — если ответственный за тревогу;
 * le — только ИП, где человек бухгалтер (`actor.legalEntityIds`); served — только обслуживаемые точки (`actor.servedLocationIds`);
 * self — своё (автор: scope.authorUserId = человек).
 */
type Access = 'yes' | 'own' | 'stock' | 'resp' | 'le' | 'served' | 'self';
type StaffRole = Exclude<Role, 'admin'>;
type Row = Partial<Record<StaffRole, Access>>;

const ANY_STAFF_OWN: Row = { point_manager: 'own', cex_receiver: 'own', warehouse_receiver: 'own' };
const STOCK_POINTS_OWN: Row = { cex_receiver: 'own', warehouse_receiver: 'own' };
const ADMIN_ONLY: Row = {};
const CHIEF: Row = { chief_accountant: 'yes' };
const CHIEF_OR_IP: Row = { chief_accountant: 'yes', ip_accountant: 'le' };
/** Отгрузка покупателю: приёмщик склада и управляющий (Маркет); тип точки сверяет команда. */
const SALE_SOURCE_OWN: Row = { warehouse_receiver: 'own', point_manager: 'own' };
const CHIEF_OR_MANAGER: Row = { chief_accountant: 'yes', point_manager: 'own' };
const NEW_ROLES_YES: Row = { chief_accountant: 'yes', ip_accountant: 'yes', cash_manager: 'yes' };

const MATRIX: Record<Permission, Row> = {
  'purchase.create': { purchaser: 'yes' },
  'receipt.confirm': ANY_STAFF_OWN,
  'request.create': ANY_STAFF_OWN,
  'request.pick': ANY_STAFF_OWN, // менеджеру — если его точка источник: это проверяет команда
  'transfer.create': ANY_STAFF_OWN,
  'supplier_return.create': STOCK_POINTS_OWN,
  'issue.create': STOCK_POINTS_OWN,
  'output.create': { cex_receiver: 'own' },
  'cutting.create': { cex_receiver: 'own' }, // вид цеха (мясной) сверяет команда, как тип точки
  'production.create': { cex_receiver: 'own' }, // вид цеха (производственный) сверяет команда
  'recipe.view': { cex_receiver: 'yes' },
  'recipe.manage': ADMIN_ONLY,
  'write_off.create': ANY_STAFF_OWN,
  'inventory.run': { ...STOCK_POINTS_OWN, point_manager: 'own' }, // управляющий — ревизия Маркета; тип точки сверяет команда
  'balances.view': { purchaser: 'stock', ...ANY_STAFF_OWN },
  'tasks.work': { purchaser: 'yes' },
  'tasks.cancel': ADMIN_ONLY,
  'tasks.assign': ADMIN_ONLY,
  'tasks.overview': CHIEF,
  'min_stock.set': { purchaser: 'yes' },
  'catalog.manage': ADMIN_ONLY,
  'catalog.quick_add': { purchaser: 'yes' },
  'users.manage': ADMIN_ONLY,
  'settings.manage': ADMIN_ONLY,
  // кнопки тревоги: у вида свои `resolvers` (alerts/types), здесь — какие роли вообще могут решать
  'alerts.resolve': { chief_accountant: 'yes', ip_accountant: 'yes' },
  'alerts.explain': {
    purchaser: 'resp', point_manager: 'resp', cex_receiver: 'resp', warehouse_receiver: 'resp',
    chief_accountant: 'resp', ip_accountant: 'resp', cash_manager: 'resp',
  },
  'document.admin_fix': ADMIN_ONLY,
  'journal.view_all': CHIEF,
  'reports.view': CHIEF,
  'feedback.submit': { purchaser: 'yes', point_manager: 'yes', cex_receiver: 'yes', warehouse_receiver: 'yes', ...NEW_ROLES_YES },
  'feedback.manage': ADMIN_ONLY,

  // справочники и статьи (M.5)
  'money.refs.manage': ADMIN_ONLY,
  'money.refs.view': CHIEF_OR_IP,
  'money.articles.manage': CHIEF,
  'money.articles.view': { chief_accountant: 'yes', point_manager: 'own' },

  // касса точки и менеджера кассы, главная касса
  'cash.shift.work': { point_manager: 'own' },
  'cash.countersign': { point_manager: 'own', cash_manager: 'served' },
  'cash.report.check': CHIEF,
  'cash.report.request_edit': CHIEF_OR_MANAGER,
  'cash.report.closed_edit': ADMIN_ONLY,
  'cash.pickup.create': { cash_manager: 'served' },
  'cash.pickup.confirm': { point_manager: 'own' },
  'cash.handover.create': { cash_manager: 'yes' },
  'cash.handover.accept': CHIEF,
  'cash.manager_expense': { cash_manager: 'yes' },
  'cash.main.issue': CHIEF,
  'cash.main.recount': CHIEF,
  'cash.audit.run': CHIEF,
  'cash.confirm': { chief_accountant: 'yes', point_manager: 'own', cash_manager: 'yes' },

  // шаги утверждений: проверка — гл. бухгалтер, утверждение — учредитель
  'approval.check': CHIEF,
  'approval.final': ADMIN_ONLY,

  'founder.payout.create': CHIEF,
  'founder.payout.confirm': ADMIN_ONLY,
  'founder.shares.manage': ADMIN_ONLY,
  'advance.issue': CHIEF,
  'advance.receive': { purchaser: 'self' },
  'advance.check': CHIEF,
  'purchase.settlement_edit': CHIEF,
  'debts.view': { chief_accountant: 'yes', purchaser: 'yes', point_manager: 'own' },
  'debts.pay': CHIEF,
  'debts.opening': CHIEF,
  'debts.due_date': CHIEF,
  'payment_request.create': { chief_accountant: 'yes', point_manager: 'own', purchaser: 'self' },
  'payment_request.mark_sent': CHIEF_OR_IP,

  'bank.work': CHIEF_OR_IP,
  'bank.recon.view': CHIEF_OR_IP,
  'bank.recon.run': CHIEF,
  'bank.week.close': CHIEF_OR_IP,
  'bank.week.reopen': ADMIN_ONLY,

  'payroll.employee.request': CHIEF_OR_MANAGER,
  'payroll.timesheet.work': { chief_accountant: 'yes', ...ANY_STAFF_OWN },
  'payroll.timesheet.close': ANY_STAFF_OWN,
  'payroll.timesheet.edit_closed': CHIEF,
  'payroll.adjust.create': CHIEF_OR_MANAGER,
  'payroll.debt.manual': CHIEF,
  'payroll.sheet.check': CHIEF,
  'payroll.sheet.approve': ADMIN_ONLY,
  'payroll.sheet.close': CHIEF,
  'payroll.payout.cash': CHIEF,
  'payroll.official.import': CHIEF_OR_IP,
  'payroll.dismiss.propose': { point_manager: 'own' },
  'payroll.dismiss.prepare': CHIEF,
  'hr.docs.upload': CHIEF_OR_MANAGER,
  'hr.docs.view': CHIEF_OR_IP,
  'hr.mvd.mark': CHIEF_OR_IP,
  'sales.customers.manage': CHIEF,
  'sales.prices.manage': ADMIN_ONLY,
  'sale.create': SALE_SOURCE_OWN, // склад и Маркет (`SALE_SOURCE_TYPES`) сверяет команда, как тип точки
  'sale.accept': SALE_SOURCE_OWN, // точка-источник документа
  'sale.correct': CHIEF,
  'sales.debts.view': CHIEF,
  'sales.debt.adjust': ADMIN_ONLY,
  'stock.month.close': ADMIN_ONLY,
  'stock.month.request_edit': ANY_STAFF_OWN, // просьба по документу своей точки; решает учредитель (`cash.report.closed_edit`)
};

/** Шаги утверждений: автор не делает шагов своего утверждения (ТЗ:170), даже учредитель. */
const NO_OWN_STEP: readonly Permission[] = ['approval.check', 'approval.final'];

/**
 * Админ проходит любую проверку (M-2: действие пустующей роли делает учредитель), кроме трёх исключений «не своё»:
 * автор входящего не принимает его, автор утверждения не делает его шагов, получатель выплаты учредителю не подтверждает её.
 * Для операций точки команда передаёт scope.locationId = ctx.actingLocationId.
 */
export function can(actor: Actor, perm: Permission, scope: PermissionScope = {}): boolean {
  if (perm === 'receipt.confirm' && scope.authorUserId && scope.authorUserId === actor.userId) return false;
  if (NO_OWN_STEP.includes(perm) && scope.authorUserId && scope.authorUserId === actor.userId) return false;
  if (perm === 'founder.payout.confirm' && scope.payeeUserId && scope.payeeUserId === actor.userId) return false;
  if (actor.role === 'admin') return true;
  switch (MATRIX[perm][actor.role as StaffRole]) {
    case 'yes':
      return true;
    case 'own':
      return Boolean(actor.locationId) && scope.locationId === actor.locationId;
    case 'stock':
      return STOCK_LOCATION_TYPES.some((t) => t === scope.locationType);
    case 'resp':
      return Boolean(scope.responsibleUserId) && scope.responsibleUserId === actor.userId;
    case 'le':
      return Boolean(scope.legalEntityId) && (actor.legalEntityIds ?? []).includes(scope.legalEntityId as string);
    case 'served':
      return Boolean(scope.locationId) && (actor.servedLocationIds ?? []).includes(scope.locationId as string);
    case 'self':
      return Boolean(scope.authorUserId) && scope.authorUserId === actor.userId;
    default:
      return false;
  }
}
