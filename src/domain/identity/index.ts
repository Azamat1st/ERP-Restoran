// identity: настройка, вход/выход, сессия → Actor, учётки и работники, проверка PIN, can («Границы» → identity).
export * from './types';
export { DEFAULT_SETUP_LOCATIONS, isSetupDone, NETWORK_SETUP_LOCATIONS, setupFirstRun, type SetupInput } from './setup';
export { changeOwnPassword, login, setOwnLocale } from './auth';
export { getSession, logout, resolveSession } from './sessions';
export { can } from './permissions';
export { buildCtx, isPerformedByAdmin } from './context';
export { listWorkspaces } from './workspaces';
// activeUsersOfRole — внутренняя (без can()): домен берёт её из './users' напрямую, в публичное API модуля не выходит.
export { createUser, listUsers, resetUserPassword, setUserActive, updateUser } from './users';
export { createWorker, listWorkers, resetWorkerPin, setWorkerActive, updateWorker, verifyWorkerPin } from './workers';
export { activeAdminCount } from './guards';
export { listMySessions, revokeAllSessions } from './deviceSessions';
export { disableAndTransfer, setServedLocations } from './staff';
export { accountantResolver, registerAccountantResolver, servedLocationIdsOf, type AccountantResolver } from './actorScope';
export { listSeenTours, markTourSeen, resetTours, type MarkTourInput } from './tours';
