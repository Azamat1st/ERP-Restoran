// Матрица прав §4 — единственное место, где решается «можно ли». Экран только прячет кнопки.
import type { Actor, Role } from '@/domain/platform/types';
import type { Permission, PermissionScope } from './types';

/** yes — везде; own — только точка учётки; stock — склады и цеха; resp — если ответственный за тревогу. */
type Access = 'yes' | 'own' | 'stock' | 'resp';
type StaffRole = Exclude<Role, 'admin'>;

const ANY_STAFF_OWN: Partial<Record<StaffRole, Access>> = { point_manager: 'own', cex_receiver: 'own', warehouse_receiver: 'own' };
const STOCK_POINTS_OWN: Partial<Record<StaffRole, Access>> = { cex_receiver: 'own', warehouse_receiver: 'own' };
const ADMIN_ONLY: Partial<Record<StaffRole, Access>> = {};

const MATRIX: Record<Permission, Partial<Record<StaffRole, Access>>> = {
  'purchase.create': { purchaser: 'yes' },
  'receipt.confirm': ANY_STAFF_OWN,
  'request.create': ANY_STAFF_OWN,
  'request.pick': ANY_STAFF_OWN, // менеджеру — если его точка источник: это проверяет команда
  'transfer.create': ANY_STAFF_OWN,
  'supplier_return.create': STOCK_POINTS_OWN,
  'issue.create': STOCK_POINTS_OWN,
  'output.create': { cex_receiver: 'own' },
  'write_off.create': ANY_STAFF_OWN,
  'inventory.run': STOCK_POINTS_OWN,
  'balances.view': { purchaser: 'stock', ...ANY_STAFF_OWN },
  'tasks.work': { purchaser: 'yes' },
  'tasks.cancel': ADMIN_ONLY,
  'min_stock.set': { purchaser: 'yes' },
  'catalog.manage': ADMIN_ONLY,
  'catalog.quick_add': { purchaser: 'yes' },
  'users.manage': ADMIN_ONLY,
  'settings.manage': ADMIN_ONLY,
  'alerts.resolve': ADMIN_ONLY,
  'alerts.explain': { purchaser: 'resp', point_manager: 'resp', cex_receiver: 'resp', warehouse_receiver: 'resp' },
  'document.admin_fix': ADMIN_ONLY,
  'journal.view_all': ADMIN_ONLY,
  'reports.view': ADMIN_ONLY,
  'feedback.submit': { purchaser: 'yes', point_manager: 'yes', cex_receiver: 'yes', warehouse_receiver: 'yes' },
  'feedback.manage': ADMIN_ONLY,
};

/**
 * Админ проходит любую проверку, кроме «автор входящего не принимает его».
 * Для операций точки команда передаёт scope.locationId = ctx.actingLocationId.
 */
export function can(actor: Actor, perm: Permission, scope: PermissionScope = {}): boolean {
  if (perm === 'receipt.confirm' && scope.authorUserId && scope.authorUserId === actor.userId) return false;
  if (actor.role === 'admin') return true;
  switch (MATRIX[perm][actor.role]) {
    case 'yes':
      return true;
    case 'own':
      return Boolean(actor.locationId) && scope.locationId === actor.locationId;
    case 'stock':
      return scope.locationType === 'warehouse' || scope.locationType === 'cex';
    case 'resp':
      return Boolean(scope.responsibleUserId) && scope.responsibleUserId === actor.userId;
    default:
      return false;
  }
}
