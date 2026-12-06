// alerts: поднять, закрыть, список, действие, объяснение, уведомить, уведомления («Границы» → alerts).
// Браузерный код импортирует только './types'.
export * from './types';
export { alertPolicyOf, registerAlertType, type AlertActionDef, type AlertTypeDef } from './registry';
export { canResolveAlert, canSeeAlert } from './audience';
export { explanationsByKey, type AlertExplanation } from './explanations';
export { escalateAlerts, reassignOpenAlerts } from './handover';
export { act, askExplanation, autoClose, explain, getAlert, listAlerts, listMyExplanationRequests, raise } from './alerts';
export { listNotifications, markNotificationsRead, notify } from './notifications';
