import { beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from '@/testkit/db';
import { withTx } from './db';
import { nextNumber } from './numbers';

describe('nextNumber (§7 «Номера»)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('20 параллельных транзакций получают 20 разных номеров', async () => {
    const numbers = await Promise.all(Array.from({ length: 20 }, () => withTx((tx) => nextNumber(tx, 'purchase'))));
    expect(new Set(numbers).size).toBe(20);
    expect(Math.min(...numbers)).toBe(1);
    expect(Math.max(...numbers)).toBe(20);
  });

  it('у каждого вида документа и у заявок свой счёт', async () => {
    const purchases = [];
    for (let i = 0; i < 3; i += 1) purchases.push(await withTx((tx) => nextNumber(tx, 'purchase')));
    const receipt = await withTx((tx) => nextNumber(tx, 'receipt'));
    const request = await withTx((tx) => nextNumber(tx, 'request'));
    expect(purchases).toEqual([1, 2, 3]);
    expect(receipt).toBe(1);
    expect(request).toBe(1);
  });

  it('номер, взятый в откатившейся транзакции, не выдаётся повторно', async () => {
    await withTx(async (tx) => {
      await nextNumber(tx, 'write_off');
      throw new Error('откат');
    }).catch(() => undefined);
    expect(await withTx((tx) => nextNumber(tx, 'write_off'))).toBe(2);
  });
});
