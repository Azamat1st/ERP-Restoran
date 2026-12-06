// reports: определения отчётов, страница, выгрузка в Excel, счётчики («Границы» → reports). Ничего не пишет.
// Браузерный код импортирует только './types'.
export * from './types';
export { REPORTS } from './registry';
export { getReportMeta, listReports, runReport } from './engine';
export { exportReport } from './export';
export { getBadges } from './badges';
export { AWAITING_RECEIPT_STATUSES, AWAITING_RECEIPT_TYPES, awaitingReceiptWhere } from './awaiting';
export { getAdminDashboard } from './dashboard';
export * from './dashboardTypes';
export { countMyTasks, listMyTasks, listTaskSources, registerTaskSource, sourcesWithTasks, TASK_GROUPS, type TaskGroup, type TaskItem, type TaskRow, type TaskSource } from './tasks';
export { FIRST_ROUND_GROUP, groupOf, listReportGroups, type ReportGroupView } from './groups';
export { getProjectsMap, type ProjectMoney, type ProjectsMap, type ProjectTile } from './projectsMap';
export { getFoundersDashboard, getPendingDecisions } from './founders';
export type * from './founders/types';
