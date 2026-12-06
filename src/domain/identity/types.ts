// Типы модуля identity («Границы» → identity). Только типы и константы: безопасно для браузера.
import type { CexKind, Id, IsoDateTime, Locale, LocationType, Role } from '@/domain/platform/types';

export type DeviceInfo = { deviceId: string | null; userAgent: string | null; ip: string | null };

export const PERMISSIONS = [
  'purchase.create', 'receipt.confirm', 'request.create', 'request.pick', 'transfer.create',
  'supplier_return.create', 'issue.create', 'output.create', 'cutting.create', 'production.create', 'recipe.view', 'recipe.manage', 'write_off.create',
  'inventory.run', 'balances.view', 'tasks.work', 'tasks.cancel', 'tasks.assign', 'tasks.overview', 'min_stock.set',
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
  'founder.payout.create', 'founder.payout.confirm', 'founder.shares.manage', 'advance.issue', 'advance.receive', 'advance.check',
  'purchase.settlement_edit', 'payment_request.create', 'payment_request.mark_sent', 'debts.view', 'debts.pay', 'debts.opening', 'debts.due_date',
  // банк
  'bank.work', 'bank.recon.view', 'bank.recon.run', 'bank.week.close', 'bank.week.reopen',
  // зарплата и кадры
  'payroll.employee.request', 'payroll.timesheet.work', 'payroll.timesheet.close', 'payroll.timesheet.edit_closed',
  'payroll.adjust.create', 'payroll.debt.manual', 'payroll.sheet.check', 'payroll.sheet.approve', 'payroll.sheet.close',
  'payroll.payout.cash', 'payroll.official.import', 'payroll.dismiss.propose', 'payroll.dismiss.prepare',
  'hr.docs.upload', 'hr.docs.view', 'hr.mvd.mark',
  // покупатели (третий круг, САЛОМ): справочник — гл. бухгалтер, цены — только учредитель
  'sales.customers.manage', 'sales.prices.manage',
  // отгрузка покупателю: склад и Маркет (тип точки сверяет команда), исправление — гл. бухгалтер; долг покупателя видит гл. бухгалтер
  'sale.create', 'sale.accept', 'sale.correct', 'sales.debts.view',
  // поправка долга покупателя (A01): начальный долг, списание, ошибочный разнос — только учредитель
  'sales.debt.adjust',
  // закрытый месяц по товару (третий круг, R12): закрывает учредитель, просит сотрудник точки документа
  'stock.month.close', 'stock.month.request_edit',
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

// ── Пространство «где я работаю» (U.3.3). Только типы и чистые функции: безопасно для браузера. ──

/** Место, где человек работает: сеть, точка, закупки и т. д. Меню и главная строятся по нему; права оно не расширяет (С11). */
export type Workspace =
  | { kind: 'network' }
  | { kind: 'location'; locationId: Id }
  | { kind: 'purchasing' }
  | { kind: 'accounting' }
  | { kind: 'ip_bank' }
  | { kind: 'cash' };

/** Вид пространства для меню и экскурсии: у точки он зависит от её типа. */
export const WORKSPACE_KINDS = ['network', 'restaurant', 'market', 'warehouse', 'cex', 'purchasing', 'accounting', 'ip_bank', 'cash'] as const;
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number];

/** Значения cookie `act_as`: `network`, `purchaser` или id точки. */
export const WORKSPACE_NETWORK = 'network';
export const WORKSPACE_PURCHASER = 'purchaser';

export const workspaceKindOf = (workspace: Workspace, locationType: LocationType | null): WorkspaceKind =>
  workspace.kind === 'location' ? (locationType ?? 'restaurant') : workspace.kind;

/** Куда ведёт главная пространства; `homeFor(role)` веб-слоя — его частный случай. */
export function homeOf(workspace: Workspace): string {
  switch (workspace.kind) {
    case 'network':
    case 'accounting':
      return '/a';
    case 'location':
      return '/l';
    case 'purchasing':
      return '/p';
    case 'ip_bank':
      return '/ip';
    case 'cash':
      return '/cash';
  }
}

/** Пространство, в котором сотрудник работает всегда (роль → место); у учредителя и точечных ролей — null (решает точка или cookie). */
export function fixedWorkspaceOf(role: Role): Workspace | null {
  if (role === 'purchaser') return { kind: 'purchasing' };
  if (role === 'chief_accountant') return { kind: 'accounting' };
  if (role === 'ip_accountant') return { kind: 'ip_bank' };
  if (role === 'cash_manager') return { kind: 'cash' };
  return null;
}

/** Одно место для выбора в переключателе: `value` кладётся в cookie `act_as`. */
export type WorkspaceOption = { value: string; workspace: Workspace; kind: WorkspaceKind; name: string | null; cexKind?: CexKind | null };
