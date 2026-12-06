// Журнал, источник «деньги»: события денежных документов постранично — без потерь и дублей, в том числе при одинаковом времени.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeWorld, resetDb, type World } from '@/testkit';
import { createMoneyDoc, ensurePlace } from '@/domain/money';
import { withTx } from '@/domain/platform';
import { runReport } from './index';

let w: World;
beforeEach(async () => { await resetDb(); w = await makeWorld(); });

describe('журнал: источник «деньги»', () => {
  it('страницы подряд по событиям с одним временем не теряют и не дублируют строк; по умолчанию — документы', async () => {
    const main = await withTx((tx) => ensurePlace(tx, { kind: 'main_cash' }, new Date('2026-12-04T07:00:00Z')));
    for (let i = 0; i < 5; i += 1) {
      await withTx((tx) => createMoneyDoc(tx, w.ctx.chief, { type: 'founder_payout', amount: 100 + i, fromPlaceId: main, idempotencyKey: randomUUID() }));
    }
    const filters = { source: 'money' };
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const res = await runReport(w.ctx.admin, { reportId: 'journal', filters, page: { cursor, limit: 2 } });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      ids.push(...res.data.rows.map((r) => String(r.id)));
      cursor = res.data.nextCursor;
      if (!cursor) break;
    }
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    const docs = await runReport(w.ctx.admin, { reportId: 'journal', filters: {} });
    expect(docs.ok && docs.data.rows).toEqual([]);
  });

  it('у события денежного документа в журнале есть сумма документа', async () => {
    const main = await withTx((tx) => ensurePlace(tx, { kind: 'main_cash' }, new Date('2026-12-04T07:00:00Z')));
    await withTx((tx) => createMoneyDoc(tx, w.ctx.chief, { type: 'founder_payout', amount: 12_345, fromPlaceId: main, idempotencyKey: randomUUID() }));
    const res = await runReport(w.ctx.admin, { reportId: 'journal', filters: { source: 'money' } });
    if (!res.ok) throw new Error(res.error.code);
    expect(res.data.columns.find((c) => c.id === 'amount')).toMatchObject({ type: 'money' });
    expect(res.data.rows.map((r) => r.amount)).toEqual([12_345]);
  });
});
