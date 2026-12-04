import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { config } from '../domain/platform/config';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
export type DbTx = Parameters<Parameters<Db['transaction']>[0]>[0];

const POOL_SIZE = 10;

// Один пул на процесс; в dev переживает перезагрузку модулей.
const holder = globalThis as unknown as { __erpPool?: Pool; __erpDb?: Db };

/** Подключение к базе (только слой домена и скрипты; веб-слой базу не видит — правило 5). */
export function getDb(): Db {
  if (!holder.__erpDb) {
    holder.__erpPool = new Pool({ connectionString: config.databaseUrl, max: POOL_SIZE });
    holder.__erpDb = drizzle(holder.__erpPool, { schema });
  }
  return holder.__erpDb;
}

export async function closeDb(): Promise<void> {
  const pool = holder.__erpPool;
  holder.__erpPool = undefined;
  holder.__erpDb = undefined;
  await pool?.end();
}
