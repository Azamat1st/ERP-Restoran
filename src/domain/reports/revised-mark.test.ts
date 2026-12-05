// Метка «исправлен» (таск 10 → 11): ревизия 2 завершённой инвентаризации — не исправление; исправление после завершения — да.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDocument, reviseDocument } from '@/domain/ledger';
import { finishInventory, saveInventoryCounts, startInventory } from '@/domain/movement';
import { withTx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { runReport } from './index';

let w: World;
const T0 = new Date('2026-12-05T06:00:00Z');
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

async function marks(id: Id) {
  const doc = data(await getDocument(w.ctx.admin, { id }));
  const history = data(await runReport(w.ctx.warehouse, { reportId: 'my_history', filters: {} })).rows;
  const journal = data(await runReport(w.ctx.admin, { reportId: 'journal', filters: {} })).rows;
  return { view: doc.marks.revised, history: (history.find((r) => r.documentId === id)?.flags as string[]).includes('revised'),
    journal: (journal.find((r) => r.documentId === id)?.flags as string[]).includes('revised') };
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

describe('«исправлен» у инвентаризации', () => {
  it('завершённая — без метки в документе, «Моей истории» и журнале; исправленная после завершения — с меткой', async () => {
    const { inventoryId } = data(await startInventory(w.ctx.warehouse, { idempotencyKey: randomUUID() }));
    data(await saveInventoryCounts(w.ctx.warehouse, { inventoryId, counts: [{ productId: w.products.rice, qty: 5 }] }));
    data(await finishInventory(w.ctx.warehouse, { inventoryId, blanks: 'keep_book' }));
    expect(await marks(inventoryId)).toEqual({ view: false, history: false, journal: false });

    await withTx((tx) => reviseDocument(tx, w.ctx.admin, { documentId: inventoryId, lines: [{ productId: w.products.rice, qty: 6 }],
      reason: 'пересчитали' }));
    expect(await marks(inventoryId)).toEqual({ view: true, history: true, journal: true });
  });
});
