import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { postOpeningBalance } from '@/domain/money';
import { runReport } from '@/domain/reports';
import { makeWorld, resetDb, type World } from '@/testkit';
import { createFounderPayout, decideFounderPayout } from './index';

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-04T07:00:00Z'));
  await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: 500_000_000 });
});

const run = (ctx: typeof w.ctx.chief) => runReport(ctx, { reportId: 'founder_payouts', filters: {} });

describe('отчёт «Выплаты учредителям»', () => {
  it('учредитель и гл. бухгалтер видят строки; «Выплачено» суммирует только подтверждённые', async () => {
    const make = async (amount: number) => {
      const r = await createFounderPayout(w.ctx.chief, { idempotencyKey: randomUUID(), amount, payeeUserId: w.ctx.admin.actor.userId, source: 'main_cash' });
      if (!r.ok) throw new Error(r.error.code);
      return r.data.docId;
    };
    const done = await make(100_000_00);
    await make(50_000_00); // остаётся на подписи
    expect((await decideFounderPayout(w.ctx.admin2, { docId: done, decision: 'approved' })).ok).toBe(true);
    for (const who of [w.ctx.chief, w.ctx.admin]) {
      const r = await run(who);
      expect(r.ok && r.data.rows.map((x) => [x.amount, x.paid, x.status]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([[50_000_00, 0, 'awaiting_approval'], [100_000_00, 100_000_00, 'done']]);
      expect(r.ok && r.data.totals).toEqual({ paid: 100_000_00 });
    }
  });

  it('роли без денег и бух. по ИП отчёт не открывают', async () => {
    for (const who of [w.ctx.purchaser, w.ctx.rest1, w.ctx.cashman, w.ctx.ipacc, w.ctx.warehouse]) {
      const r = await run(who);
      expect(r.ok ? 'OK' : r.error.code).toBe('FORBIDDEN');
    }
  });
});
