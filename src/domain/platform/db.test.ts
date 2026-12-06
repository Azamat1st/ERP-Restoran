import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '@/testkit';
import { pingDb, withTx } from './db';

const count = () => withTx(async (tx) => (await tx.execute<{ n: number }>(sql`select count(*)::int as n from locations`)).rows[0].n);
const insertLocation = (name: string) =>
  withTx((tx) => tx.execute(sql`insert into locations (name, type, created_at) values (${name}, 'warehouse', now())`));

describe('withTx / pingDb', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('withTx фиксирует результат, а исключение внутри откатывает всё и уходит наружу', async () => {
    await insertLocation('Склад');
    await expect(
      withTx(async (tx) => {
        await tx.execute(sql`insert into locations (name, type, cex_kind, created_at) values ('Цех', 'cex', 'meat', now())`);
        throw new Error('поломка');
      }),
    ).rejects.toThrow('поломка');
    expect(await count()).toBe(1);
  });

  it('pingDb: база доступна', async () => {
    expect(await pingDb()).toBe(true);
  });
});
