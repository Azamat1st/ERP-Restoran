import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { postOpeningBalance } from '@/domain/money';
import { makeWorld, resetDb, type World } from '@/testkit';
import { confirmCashTransfer, createCashPickup, getTransferAct, listServedDailyReports } from './index';

let w: World;
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-05T08:00:00Z'));
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'point_till', locationId: w.loc.rest1 }, amount: 100_000 }));
});

describe('акт для печати', () => {
  it('книгу и разницу видят автор и сеть, управляющий точки — только сумму; чужая точка и чужая роль — FORBIDDEN', async () => {
    const made = must(await createCashPickup(w.ctx.cashman, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, counted: 90_000 }));
    const own = must(await getTransferAct(w.ctx.cashman, { docId: made.docId }));
    expect(own).toMatchObject({ amount: 90_000, expectedBook: 100_000, diff: -10_000 });
    expect(must(await getTransferAct(w.ctx.admin, { docId: made.docId })).diff).toBe(-10_000);
    const confirmer = must(await getTransferAct(w.ctx.rest1, { docId: made.docId }));
    expect(confirmer).toMatchObject({ amount: 90_000, expectedBook: null, diff: null });
    const foreign = await getTransferAct(w.ctx.rest2, { docId: made.docId });
    expect(foreign.ok ? 'OK' : foreign.error.code).toBe('FORBIDDEN');
    const stranger = await getTransferAct(w.ctx.purchaser, { docId: made.docId });
    expect(stranger.ok ? 'OK' : stranger.error.code).toBe('FORBIDDEN');
    must(await confirmCashTransfer(w.ctx.rest1, { docId: made.docId }));
    expect(must(await getTransferAct(w.ctx.admin, { docId: made.docId })).status).toBe('done');
  });

  it('отчёты дня видит только менеджер кассы и только своих точек', async () => {
    expect(must(await listServedDailyReports(w.ctx.cashman))).toEqual([]);
    const denied = await listServedDailyReports(w.ctx.rest1);
    expect(denied.ok ? 'OK' : denied.error.code).toBe('FORBIDDEN');
  });
});
