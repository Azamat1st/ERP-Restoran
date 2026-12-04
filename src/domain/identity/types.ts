// Типы модуля identity («Границы» → identity). Только типы и константы: безопасно для браузера.
import type { Id, IsoDateTime, Locale, LocationType, Role } from '@/domain/platform/types';

export type DeviceInfo = { deviceId: string | null; userAgent: string | null; ip: string | null };

export const PERMISSIONS = [
  'purchase.create', 'receipt.confirm', 'request.create', 'request.pick', 'transfer.create',
  'supplier_return.create', 'issue.create', 'output.create', 'write_off.create',
  'inventory.run', 'balances.view', 'tasks.work', 'tasks.cancel', 'min_stock.set',
  'catalog.manage', 'catalog.quick_add', 'users.manage', 'settings.manage',
  'alerts.resolve', 'alerts.explain', 'document.admin_fix', 'journal.view_all',
  'reports.view', 'feedback.submit', 'feedback.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Область проверки: точка операции (её тип — для «склады и цеха»), автор входящего, ответственный за тревогу. */
export type PermissionScope = {
  locationId?: Id | null;
  locationType?: LocationType | null;
  authorUserId?: Id | null;
  responsibleUserId?: Id | null;
};

export type UserRow = {
  id: Id; fullName: string; login: string; role: Role; locationId: Id | null;
  locale: Locale; isActive: boolean; mustChangePassword: boolean; createdAt: IsoDateTime;
};
export type WorkerRow = { id: Id; fullName: string; locationId: Id; isActive: boolean; pinLockedUntil: IsoDateTime | null };

/** Сессия для веб-слоя: кто вошёл и должен ли он сначала сменить временный пароль. */
export type SessionInfo = { actor: import('@/domain/platform/types').Actor; mustChangePassword: boolean };

/** Какой тип точки нужен роли (§4); null — роль без точки. */
export const ROLE_LOCATION_TYPES: Record<Role, readonly LocationType[] | null> = {
  admin: null,
  purchaser: null,
  point_manager: ['restaurant', 'market'],
  cex_receiver: ['cex'],
  warehouse_receiver: ['warehouse'],
};
/** Точки, к которым привязываются работники с PIN. */
export const WORKER_LOCATION_TYPES: readonly LocationType[] = ['cex', 'warehouse'];
export const MAX_ACTIVE_ADMINS = 2;
