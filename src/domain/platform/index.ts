// platform: подключение к БД, транзакции, конфиг, часы, общие типы, лог, номера, фоновые проверки.
// Браузерный код импортирует только './types' и './result' — остальное тянет pg.
export * from './types';
export * from './result';
export * from './defaults';
export { clock } from './clock';
export { assertConfig, config, ConfigError, loadConfig, type Config } from './config';
export { logger } from './logger';
export { pingDb, withTx, type Tx } from './db';
export { nextNumber } from './numbers';
export { recordEntityEvent, type EntityEventInput } from './events';
export { registerJob, startJobs } from './jobs';
export { localDateIn, localDateTimeIn, localDaysInterval } from './businessDay';
export { dayEndSql, dayStartSql, inLocalDaysSql, localDaySql, localDayTextSql } from './businessDaySql';
