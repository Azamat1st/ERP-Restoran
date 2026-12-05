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
  // деньги и зарплата (M.5): справочники и статьи
  'money.refs.manage', 'money.refs.view', 'money.articles.manage', 'money.articles.view',
  // касса точки и менеджера, главная касса
  'cash.shift.work', 'cash.countersign', 'cash.report.check', 'cash.report.request_edit', 'cash.report.closed_edit',
  'cash.pickup.create', 'cash.pickup.confirm', 'cash.handover.create', 'cash.handover.accept', 'cash.manager_expense',
  'cash.main.issue', 'cash.main.recount', 'cash.audit.run', 'cash.confirm',
  // утверждения: шаг «проверить» (гл. бухгалтер) и шаг «утвердить» (учредитель); автор своё не решает
  'approval.check', 'approval.final',
  // учредители, подотчёт, закупка «подотчёт / долг», заявки на оплату
  'founder.payout.create', 'founder.payout.confirm', 'advance.issue', 'advance.receive', 'advance.check',
  'purchase.settlement_edit', 'payment_request.create', 'payment_request.mark_sent',
  // банк
  'bank.work', 'bank.recon.view', 'bank.recon.run', 'bank.week.close', 'bank.week.reopen',
  // зарплата и кадры
  'payroll.employee.request', 'payroll.timesheet.work', 'payroll.timesheet.close', 'payroll.timesheet.edit_closed',
  'payroll.adjust.create', 'payroll.debt.manual', 'payroll.sheet.check', 'payroll.sheet.approve', 'payroll.sheet.close',
  'payroll.payout.cash', 'payroll.official.import', 'payroll.dismiss.propose', 'payroll.dismiss.prepare',
  'hr.docs.upload', 'hr.docs.view', 'hr.mvd.mark',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Область проверки: точка операции (её тип — для «склады и цеха»), автор входящего, ответственный за тревогу. */
export type PermissionScope = {
  locationId?: Id | null;
  locationType?: LocationType | null;
  authorUserId?: Id | null;
  responsibleUserId?: Id | null;
  /** ИП операции — для доступа `le` (бухгалтер по ИП: только его ИП, `actor.legalEntityIds`). */
  legalEntityId?: Id | null;
  /** Получатель выплаты учредителю: себе её не подтверждают. */
  payeeUserId?: Id | null;
};

export type UserRow = {
  id: Id; fullName: string; login: string; role: Role; locationId: Id | null;
  locale: Locale; isActive: boolean; mustChangePassword: boolean; createdAt: IsoDateTime;
};
export type SessionRow = { id: Id; deviceId: string | null; userAgent: string | null; ip: string | null; createdAt: IsoDateTime;
  lastSeenAt: IsoDateTime; isCurrent: boolean };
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
  chief_accountant: null,
  ip_accountant: null,
  cash_manager: null, // точки менеджера кассы — `user_locations`, не `users.location_id`
};
/** Точки, к которым привязываются работники с PIN: теперь и рестораны с Маркетом (PIN аванса и второй подписи, M-15, M-17). */
export const WORKER_LOCATION_TYPES: readonly LocationType[] = ['cex', 'warehouse', 'restaurant', 'market'];
/** Точки с кассой — их обслуживает менеджер кассы. */
export const CASH_LOCATION_TYPES: readonly LocationType[] = ['restaurant', 'market'];
export const MAX_ACTIVE_ADMINS = 2;
