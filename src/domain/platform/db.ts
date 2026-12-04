import { sql } from 'drizzle-orm';
import { type DbTx, getDb } from '@/db/client';
import { logger } from './logger';

/** Транзакция Drizzle; наружу из домена не выходит. */
export type Tx = DbTx;

/** Открывает транзакцию; исключение внутри fn откатывает её и уходит дальше. */
export async function withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return getDb().transaction(fn);
}

/** Доступна ли база (для GET /api/health). */
export async function pingDb(): Promise<boolean> {
  try {
    await getDb().execute(sql`select 1`);
    return true;
  } catch (error) {
    logger.error('db.ping_failed', { error });
    return false;
  }
}
