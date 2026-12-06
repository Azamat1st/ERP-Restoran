// Реестр разделов и раскладки 9 пространств (U.3.4, «Единая карта маршрутов»). Чистые данные, без React и базы:
// из него питаются панель, нижнее меню, «Разделы», плитки, заголовок, «?» и экскурсия.
// Новый пункт — одна запись в NAV_ITEMS и id в раскладке. Пункт без готового экрана стоит с `ready: false` и не показывается:
// владелец экрана переключает флаг одной строкой, когда страница слита.
import type { Permission } from '@/domain/identity/types';
import type { WorkspaceKind } from '@/domain/identity/types';
import type { CexKind, Role } from '@/domain/platform/types';
import type { IconName } from '@/ui/kit/Icon';

export type NavTab = { id: string; labelKey: string; href: string; ready?: boolean };

export type NavRecord = {
  /** `net_`, `pt_`, `wh_`, `pur_`, `ip_`, `cash_` — карта маршрутов. Подсказка — `help.<id>.hint`. */
  id: string;
  /** Подпись раздела: словарь `nav`. Общая у пунктов с одинаковым смыслом. */
  labelKey: string;
  icon: IconName;
  href: string;
  /** Префиксы адресов, на которых пункт подсвечен (`?` — параметр: `/l/requests?to=cex`). */
  match: readonly string[];
  tabs?: readonly NavTab[];
  /** Источник «Задач» этого пункта (чип `/tasks?source=`). */
  taskSource?: string;
  ready: boolean;
  /** Кто видит: роли (пусто — все роли пространства) и право `can()`; учредитель проходит право всегда. */
  roles?: readonly Role[];
  perm?: Permission;
  /** Только в цехе этого вида (`locations.cex_kind`); в остальных местах и в цехе другого вида пункта нет. */
  cexKind?: CexKind;
};

const ADMIN_ONLY: readonly Role[] = ['admin'];
const NETWORK_MONEY: readonly Role[] = ['admin', 'chief_accountant'];
const POINT: readonly Role[] = ['admin', 'point_manager'];
const STOCK_POINT: readonly Role[] = ['admin', 'warehouse_receiver', 'cex_receiver'];

const item = (r: NavRecord): NavRecord => r;

export const NAV_ITEMS: readonly NavRecord[] = [
  // Сеть и бухгалтерия
  item({ id: 'net_map', labelKey: 'nav.map', icon: 'map', href: '/a/map', match: ['/a/map'], ready: true, roles: ADMIN_ONLY }),
  item({ id: 'net_overview', labelKey: 'nav.overview.network', icon: 'layout', href: '/a', match: ['/a?', '/a/indicators'], ready: true, roles: NETWORK_MONEY }),
  item({ id: 'net_daily', labelKey: 'nav.daily', icon: 'clipboard', href: '/a/money/daily', match: ['/a/money/daily'], taskSource: 'cash.report_check', ready: true, roles: NETWORK_MONEY, perm: 'cash.report.check' }),
  item({ id: 'net_reports', labelKey: 'nav.reports', icon: 'calendar-days', href: '/a/reports', match: ['/a/reports'], ready: true, roles: NETWORK_MONEY, perm: 'reports.view' }),
  item({ id: 'net_report_log', labelKey: 'nav.reportLog', icon: 'file', href: '/a/money/report-log', match: ['/a/money/report-log'], ready: true, roles: NETWORK_MONEY }),
  item({ id: 'net_compare', labelKey: 'nav.compare', icon: 'chart', href: '/a/compare', match: ['/a/compare'], ready: true, roles: NETWORK_MONEY }),
  item({ id: 'net_income', labelKey: 'nav.income', icon: 'arrow-down-right', href: '/a/money/income', match: ['/a/money/income'], ready: true, roles: NETWORK_MONEY }),
  item({ id: 'net_expenses', labelKey: 'nav.expenses', icon: 'receipt', href: '/a/money/expenses', match: ['/a/money/expenses'], ready: true, roles: NETWORK_MONEY }),
  item({ id: 'net_money_flow', labelKey: 'nav.moneyFlow', icon: 'wallet', href: '/a/money/flow', match: ['/a/money/flow'], ready: true, roles: NETWORK_MONEY }),
  item({ id: 'net_accounts', labelKey: 'nav.accounts', icon: 'arrow-left-right', href: '/a/money/accounts', match: ['/a/money/accounts'], taskSource: 'money.approvals', ready: true, roles: NETWORK_MONEY }),
  item({ id: 'net_acquiring', labelKey: 'nav.acquiring', icon: 'card', href: '/a/money/acquiring', match: ['/a/money/acquiring'], taskSource: 'bank.week_close', ready: true, roles: NETWORK_MONEY }),
  item({ id: 'net_payroll', labelKey: 'nav.payroll', icon: 'users', href: '/a/payroll', match: ['/a/payroll'], ready: true, taskSource: 'payroll.sheet', roles: NETWORK_MONEY }),
  item({ id: 'net_stock', labelKey: 'nav.stock', icon: 'warehouse', href: '/a/reports/balances', match: ['/a/reports/balances', '/a/directory/products', '/a/directory/min-stock', '/a/reports?group=goods', '/a/directory/recipes', '/a/stock-months'], ready: true, roles: NETWORK_MONEY,
    tabs: [{ id: 'balances', labelKey: 'nav.tab.balances', href: '/a/reports/balances' }, { id: 'products', labelKey: 'nav.tab.products', href: '/a/directory/products' },
      { id: 'min_stock', labelKey: 'nav.tab.minStock', href: '/a/directory/min-stock' }, { id: 'reports', labelKey: 'nav.tab.reports', href: '/a/reports?group=goods' },
      { id: 'recipes', labelKey: 'nav.tab.recipes', href: '/a/directory/recipes' }, { id: 'stock_months', labelKey: 'nav.tab.stockMonths', href: '/a/stock-months' }] }),
  item({ id: 'net_purchasing', labelKey: 'nav.purchasing', icon: 'shopping-cart', href: '/a/reports/purchases', match: ['/a/reports/purchases', '/a/reports/requests', '/a/purchasing/tasks', '/a/directory/suppliers', '/a/reports/price_history', '/a/reports/purchasers', '/a/money/advances', '/a/money/debts', '/a/money/requests'], ready: true, roles: NETWORK_MONEY, taskSource: 'payables.advance',
    tabs: [{ id: 'purchases', labelKey: 'nav.tab.purchases', href: '/a/reports/purchases' }, { id: 'requests', labelKey: 'nav.tab.requests', href: '/a/reports/requests' },
      { id: 'purchasing_tasks', labelKey: 'nav.tab.purchasingTasks', href: '/a/purchasing/tasks' }, { id: 'suppliers', labelKey: 'nav.tab.suppliers', href: '/a/directory/suppliers' }, { id: 'prices', labelKey: 'nav.tab.prices', href: '/a/reports/price_history' },
      { id: 'purchasers', labelKey: 'nav.tab.purchasers', href: '/a/reports/purchasers' }, { id: 'advances', labelKey: 'nav.tab.advances', href: '/a/money/advances' },
      { id: 'debts', labelKey: 'nav.tab.debts', href: '/a/money/debts' }, { id: 'payment_requests', labelKey: 'nav.tab.paymentRequests', href: '/a/money/requests' }] }),
  item({ id: 'net_customers', labelKey: 'nav.customers', icon: 'handshake', href: '/a/customers', match: ['/a/customers'], ready: true, roles: NETWORK_MONEY }),
  item({ id: 'net_control', labelKey: 'nav.control', icon: 'shield', href: '/a/alerts', match: ['/a/alerts', '/a/journal', '/a/suggestions'], ready: true, roles: NETWORK_MONEY, taskSource: 'alerts.open',
    tabs: [{ id: 'alerts', labelKey: 'nav.tab.alerts', href: '/a/alerts' }, { id: 'journal', labelKey: 'nav.tab.journal', href: '/a/journal' }, { id: 'suggestions', labelKey: 'nav.tab.suggestions', href: '/a/suggestions' }] }),
  item({ id: 'net_locations', labelKey: 'nav.locations', icon: 'building', href: '/a/directory/locations', match: ['/a/directory/locations', '/a/directory/revenue-plan', '/a/settings'], ready: true, roles: ADMIN_ONLY, perm: 'settings.manage',
    tabs: [{ id: 'locations', labelKey: 'nav.tab.locations', href: '/a/directory/locations' }, { id: 'plan', labelKey: 'nav.tab.plan', href: '/a/directory/revenue-plan' },
      { id: 'settings', labelKey: 'nav.tab.settings', href: '/a/settings' }] }),
  item({ id: 'net_access', labelKey: 'nav.access', icon: 'lock-keyhole', href: '/a/directory/users', match: ['/a/directory/users', '/a/directory/workers'], ready: true, roles: ADMIN_ONLY, perm: 'users.manage',
    tabs: [{ id: 'users', labelKey: 'nav.tab.users', href: '/a/directory/users' }, { id: 'workers', labelKey: 'nav.tab.workers', href: '/a/directory/workers' }] }),

  // Банк ИП
  item({ id: 'ip_overview', labelKey: 'nav.overview.ip', icon: 'layout', href: '/ip', match: ['/ip?'], ready: true, roles: ['ip_accountant'] }),
  item({ id: 'ip_accounts', labelKey: 'nav.accounts', icon: 'arrow-left-right', href: '/ip/accounts', match: ['/ip/accounts'], ready: true, roles: ['ip_accountant'] }),
  item({ id: 'ip_requests', labelKey: 'nav.paymentRequests', icon: 'coins', href: '/ip/requests', match: ['/ip/requests'], ready: true, roles: ['ip_accountant'] }),
  item({ id: 'ip_income', labelKey: 'nav.income', icon: 'arrow-down-right', href: '/ip/income', match: ['/ip/income'], ready: true, roles: ['ip_accountant'] }),
  item({ id: 'ip_expenses', labelKey: 'nav.expenses', icon: 'receipt', href: '/ip/expenses', match: ['/ip/expenses'], ready: true, roles: ['ip_accountant'] }),
  item({ id: 'ip_acquiring', labelKey: 'nav.acquiring', icon: 'card', href: '/ip/acquiring', match: ['/ip/acquiring'], taskSource: 'bank.week_close', ready: true, roles: ['ip_accountant'] }),
  item({ id: 'ip_payroll', labelKey: 'nav.payrollOfficial', icon: 'users', href: '/ip/payroll', match: ['/ip/payroll'], ready: true, roles: ['ip_accountant'] }),

  // Касса менеджера
  item({ id: 'cash_overview', labelKey: 'nav.overview.cash', icon: 'layout', href: '/cash', match: ['/cash?'], ready: true, roles: ['cash_manager'] }),
  item({ id: 'cash_transfers', labelKey: 'nav.accounts', icon: 'arrow-left-right', href: '/cash/transfers', match: ['/cash/transfers'], taskSource: 'cash.pickup_due', ready: true, roles: ['cash_manager'] }),
  item({ id: 'cash_daily', labelKey: 'nav.daily', icon: 'clipboard', href: '/cash/daily', match: ['/cash/daily'], taskSource: 'cash.report_due', ready: true, roles: ['cash_manager'] }),
  item({ id: 'cash_book', labelKey: 'nav.moneyFlow', icon: 'wallet', href: '/cash/book', match: ['/cash/book'], taskSource: 'cash.handover_due', ready: true, roles: ['cash_manager'] }),

  // Ресторан и Маркет
  item({ id: 'pt_overview', labelKey: 'nav.overview.restaurant', icon: 'layout', href: '/l', match: ['/l?'], ready: true, roles: POINT }),
  item({ id: 'pt_report', labelKey: 'nav.daily', icon: 'clipboard', href: '/l/report', match: ['/l/report', '/money/report'], taskSource: 'cash.report_fix', ready: true, roles: POINT }),
  item({ id: 'pt_expenses', labelKey: 'nav.expenses', icon: 'receipt', href: '/l/expenses', match: ['/l/expenses'], ready: true, roles: POINT }),
  item({ id: 'pt_cash_book', labelKey: 'nav.moneyFlow', icon: 'wallet', href: '/l/cash-book', match: ['/l/cash-book'], taskSource: 'money.confirm', ready: true, roles: POINT }),
  item({ id: 'pt_transfers', labelKey: 'nav.accounts', icon: 'arrow-left-right', href: '/l/transfers', match: ['/l/transfers'], taskSource: 'money.confirm', ready: true, roles: POINT }),
  item({ id: 'pt_report_log', labelKey: 'nav.reportLog', icon: 'file', href: '/l/report-log', match: ['/l/report-log'], ready: true, roles: POINT }),
  item({ id: 'pt_staff', labelKey: 'nav.staff', icon: 'users', href: '/l/staff', match: ['/l/staff', '/l/timesheet'], ready: true, roles: POINT }),
  item({ id: 'pt_stock', labelKey: 'nav.myStock', icon: 'warehouse', href: '/l/stock', match: ['/l/stock', '/history'], ready: true, roles: POINT, perm: 'balances.view',
    tabs: [{ id: 'stock', labelKey: 'nav.tab.received', href: '/l/stock' }, { id: 'docs', labelKey: 'nav.tab.documents', href: '/history' }] }),
  // Маркет — точка с остатком (решение 4 части A2B): вместо «Получено» — остаток, прежнее «Получено» и документы вкладками.
  item({ id: 'mk_stock', labelKey: 'nav.marketStock', icon: 'warehouse', href: '/l/stock', match: ['/l/stock', '/history'], ready: true, roles: POINT, perm: 'balances.view',
    tabs: [{ id: 'stock', labelKey: 'nav.tab.balances', href: '/l/stock' }, { id: 'received', labelKey: 'nav.tab.received', href: '/l/stock?view=received' },
      { id: 'docs', labelKey: 'nav.tab.documents', href: '/history' }] }),
  item({ id: 'pt_debts', labelKey: 'nav.debts', icon: 'coins', href: '/l/debts', match: ['/l/debts', '/l/debts?tab=requests'], ready: true, roles: POINT }),
  item({ id: 'pt_requests_wh', labelKey: 'nav.requestsWarehouse', icon: 'shopping-cart', href: '/l/requests?to=warehouse', match: ['/l/requests?to=warehouse'], ready: true, roles: POINT, perm: 'request.create' }),
  item({ id: 'pt_requests_cex', labelKey: 'nav.requestsCex', icon: 'scissors', href: '/l/requests?to=cex', match: ['/l/requests?to=cex'], ready: true, roles: POINT, perm: 'request.create' }),

  // Закупки
  item({ id: 'pur_home', labelKey: 'nav.overview.purchasing', icon: 'shopping-cart', href: '/p', match: ['/p?', '/p/purchase', '/p/tasks'], ready: true, roles: ['admin', 'purchaser'] }),
  item({ id: 'pur_order', labelKey: 'purchasing.ui.home.orderTile', icon: 'package', href: '/p/purchase?kind=supplier_order', match: ['/p/purchase?kind=supplier_order'], ready: true, roles: ['admin', 'purchaser'] }),
  item({ id: 'pur_advance', labelKey: 'nav.daily', icon: 'clipboard', href: '/p/advance', match: ['/p/advance'], ready: true, taskSource: 'payables.advance', roles: ['admin', 'purchaser'] }),
  item({ id: 'pur_min_stock', labelKey: 'nav.minStockAlerts', icon: 'bell', href: '/tasks?source=min_stock', match: ['/tasks?source=min_stock'], ready: true, roles: ['admin', 'purchaser'], taskSource: 'min_stock' }),
  item({ id: 'pur_suppliers', labelKey: 'nav.supplierReport', icon: 'file', href: '/p/prices', match: ['/p/prices', '/p/debts', '/p/requests'], ready: true, roles: ['admin', 'purchaser'],
    tabs: [{ id: 'prices', labelKey: 'nav.tab.prices', href: '/p/prices' }, { id: 'debts', labelKey: 'nav.tab.debts', href: '/p/debts' }, { id: 'requests', labelKey: 'nav.tab.paymentRequests', href: '/p/requests' }] }),
  item({ id: 'pur_stock', labelKey: 'nav.stockProducts', icon: 'warehouse', href: '/p/stock', match: ['/p/stock'], ready: true, roles: ['admin', 'purchaser'] }),
  item({ id: 'pur_requests', labelKey: 'nav.warehouseRequests', icon: 'clipboard-check', href: '/tasks?source=request', match: ['/tasks?source=request'], ready: true, roles: ['admin', 'purchaser'], taskSource: 'request' }),

  // Основной склад и цех
  item({ id: 'wh_home', labelKey: 'nav.shipRequests', icon: 'clipboard', href: '/l', match: ['/l?', '/l/pick'], ready: true, roles: STOCK_POINT }),
  item({ id: 'wh_output', labelKey: 'nav.output', icon: 'factory', href: '/l/output', match: ['/l/output'], ready: true, roles: ['admin', 'cex_receiver'], perm: 'output.create' }),
  // Разделка — мясной цех, выпуск по рецепту и рецепты — производственный (круг 3, A1 1.4). Права и экраны заводят таски 03 и 06.
  item({ id: 'wh_cutting', labelKey: 'nav.cutting', icon: 'scissors', href: '/l/cutting', match: ['/l/cutting'], ready: true, roles: ['admin', 'cex_receiver'], perm: 'cutting.create', cexKind: 'meat' }),
  item({ id: 'wh_production', labelKey: 'nav.production', icon: 'factory', href: '/l/production', match: ['/l/production'], ready: true, roles: ['admin', 'cex_receiver'], perm: 'production.create', cexKind: 'production' }),
  item({ id: 'wh_recipes', labelKey: 'nav.recipes', icon: 'chef-hat', href: '/l/recipes', match: ['/l/recipes'], ready: true, roles: ['admin', 'cex_receiver'], perm: 'recipe.view', cexKind: 'production' }),
  item({ id: 'wh_day', labelKey: 'nav.daily', icon: 'clipboard', href: '/l/day', match: ['/l/day'], ready: true, roles: STOCK_POINT }),
  item({ id: 'wh_suppliers', labelKey: 'nav.supplierReport', icon: 'file', href: '/l/suppliers', match: ['/l/suppliers'], ready: true, roles: STOCK_POINT }),
  item({ id: 'wh_stock', labelKey: 'nav.stockDocs', icon: 'warehouse', href: '/l/stock', match: ['/l/stock', '/history'], ready: true, roles: STOCK_POINT, perm: 'balances.view',
    tabs: [{ id: 'stock', labelKey: 'nav.tab.balances', href: '/l/stock' }, { id: 'docs', labelKey: 'nav.tab.documents', href: '/history' }] }),
  item({ id: 'wh_requests', labelKey: 'nav.purchaseRequests', icon: 'shopping-cart', href: '/l/requests', match: ['/l/requests'], ready: true, roles: STOCK_POINT }),
  item({ id: 'wh_timesheet', labelKey: 'nav.timesheet', icon: 'calendar-check', href: '/l/timesheet', match: ['/l/timesheet'], ready: true, roles: STOCK_POINT }),
];

export const NAV_BY_ID: ReadonlyMap<string, NavRecord> = new Map(NAV_ITEMS.map((r) => [r.id, r]));

export type NavGroupDef = { titleKey?: string; ids: readonly string[] };

export type ActionRowDef = { labelKey: string; href: string; icon: IconName };
/** Строка действия цеха по виду: встаёт вместо `action`, только когда пункт `navId` виден (готов и разрешён). */
export type CexActionRowDef = ActionRowDef & { navId: string };

export type WorkspaceLayout = {
  /** Подпись места в переключателе, если оно не точка. */
  switcherKey: string;
  groups: readonly NavGroupDef[];
  /** Главная: пункт, на который ведёт «Главная» внизу. */
  home: string;
  /** Плитки главной по порядку (id пунктов). */
  tiles: readonly string[];
  action: ActionRowDef | null;
  actionByCexKind?: Readonly<Partial<Record<CexKind, CexActionRowDef>>>;
  /** Свой адрес истории: тогда третий пункт внизу — «История», иначе «Разделы». */
  historyHref?: string;
  /** Подписи пунктов в этом пространстве вместо общих. */
  labels?: Readonly<Record<string, string>>;
};

const NET_GROUPS: readonly NavGroupDef[] = [
  { titleKey: 'nav.group.home', ids: ['net_map', 'net_overview'] },
  { titleKey: 'nav.group.reports', ids: ['net_daily', 'net_reports', 'net_report_log', 'net_compare'] },
  { titleKey: 'nav.group.finance', ids: ['net_income', 'net_expenses', 'net_money_flow', 'net_accounts', 'net_acquiring'] },
  { titleKey: 'nav.group.projects', ids: ['net_payroll', 'net_stock', 'net_purchasing', 'net_customers', 'net_control', 'net_locations', 'net_access'] },
];
const POINT_GROUPS: readonly NavGroupDef[] = [
  { ids: ['pt_overview', 'pt_report', 'pt_expenses', 'pt_cash_book', 'pt_transfers', 'pt_report_log', 'pt_staff', 'pt_stock', 'pt_debts', 'pt_requests_wh', 'pt_requests_cex'] },
];
const STOCK_GROUPS = (extra: readonly string[]): readonly NavGroupDef[] => [
  { ids: ['wh_home', ...extra, 'wh_day', 'wh_suppliers', 'wh_stock', 'wh_requests', 'wh_timesheet'] },
];

const POINT_TILES = ['pt_requests_wh', 'pt_stock', 'pt_report', 'pt_expenses', 'pt_staff'] as const;
/** У Маркета на месте «Получено» (`pt_stock`) — остаток Маркета (`mk_stock`): тот же порядок, та же подпись «Товары магазина». */
const toMarket = (id: string) => (id === 'pt_stock' ? 'mk_stock' : id);
const MARKET_GROUPS: readonly NavGroupDef[] = POINT_GROUPS.map((g) => ({ ...g, ids: g.ids.map(toMarket) }));
const NEW_REQUEST: ActionRowDef = { labelKey: 'nav.action.newRequest', href: '/l/requests', icon: 'plus' };
const STOCK_TILES = ['wh_stock', 'wh_requests'] as const;

export const WORKSPACE_LAYOUT: Readonly<Record<WorkspaceKind, WorkspaceLayout>> = {
  network: { switcherKey: 'nav.switcher.network', groups: NET_GROUPS, home: 'net_overview', tiles: [], action: { labelKey: 'nav.action.find', href: '/sections', icon: 'search' } },
  accounting: {
    switcherKey: 'nav.switcher.accounting',
    groups: NET_GROUPS.map((g) => ({ ...g, ids: g.ids.filter((id) => !['net_map', 'net_locations', 'net_access'].includes(id)) })),
    home: 'net_overview', tiles: ['net_daily', 'net_expenses', 'net_accounts', 'net_payroll'],
    action: { labelKey: 'nav.action.checkDaily', href: '/a/money/daily?status=submitted', icon: 'clipboard' },
  },
  ip_bank: {
    switcherKey: 'nav.switcher.ipBank', groups: [{ ids: ['ip_overview', 'ip_accounts', 'ip_requests', 'ip_income', 'ip_expenses', 'ip_acquiring', 'ip_payroll'] }],
    home: 'ip_overview', tiles: ['ip_accounts', 'ip_requests', 'ip_income', 'ip_expenses', 'ip_acquiring', 'ip_payroll'],
    action: { labelKey: 'nav.action.uploadStatement', href: '/ip/accounts', icon: 'upload' },
  },
  cash: {
    switcherKey: 'nav.switcher.cash', groups: [{ ids: ['cash_overview', 'cash_transfers', 'cash_daily', 'cash_book'] }],
    home: 'cash_overview', tiles: ['cash_transfers', 'cash_daily', 'cash_book'],
    action: { labelKey: 'nav.action.pickupCash', href: '/cash/transfers', icon: 'banknote' },
  },
  restaurant: { switcherKey: 'nav.switcher.restaurant', groups: POINT_GROUPS, home: 'pt_overview', tiles: POINT_TILES, action: NEW_REQUEST },
  market: { switcherKey: 'nav.switcher.market', groups: MARKET_GROUPS, home: 'pt_overview', tiles: POINT_TILES.map(toMarket), action: NEW_REQUEST,
    labels: { pt_overview: 'nav.overview.market' } },
  warehouse: { switcherKey: 'nav.switcher.warehouse', groups: STOCK_GROUPS([]), home: 'wh_home', tiles: STOCK_TILES,
    action: { labelKey: 'nav.action.pick', href: '/l', icon: 'clipboard' } },
  cex: { switcherKey: 'nav.switcher.cex', groups: STOCK_GROUPS(['wh_output', 'wh_cutting', 'wh_production', 'wh_recipes']), home: 'wh_home', tiles: STOCK_TILES,
    action: { labelKey: 'nav.action.output', href: '/l/output', icon: 'factory' },
    actionByCexKind: {
      meat: { labelKey: 'nav.action.cutting', href: '/l/cutting', icon: 'scissors', navId: 'wh_cutting' },
      production: { labelKey: 'nav.action.production', href: '/l/production', icon: 'factory', navId: 'wh_production' },
    } },
  purchasing: {
    switcherKey: 'nav.switcher.purchasing',
    groups: [{ ids: ['pur_home', 'pur_advance', 'pur_min_stock', 'pur_suppliers', 'pur_stock', 'pur_requests'] }],
    home: 'pur_home', tiles: ['pur_order', 'pur_stock', 'pur_min_stock', 'pur_requests', 'pur_suppliers', 'pur_advance'],
    action: { labelKey: 'nav.action.newPurchase', href: '/p/purchase?kind=self', icon: 'plus' }, historyHref: '/p/purchases',
  },
};
