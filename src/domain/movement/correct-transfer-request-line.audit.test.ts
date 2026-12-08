// АУДИТ (goods), инвариант 8: «отгружено» строки заявки = сумма строк живых отгрузок по ней — и после исправления отгрузки.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { correctTransfer, createRequest, getPickList, getRequest, ship } from '@/domain/movement';
import { deactivateRestWorker, makeWorld, resetDb, type World } from '@/testkit';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
const must = <T>(r: { ok: true; data: T } | { ok: false }): T => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };

/** По строкам заявки: заказано, «отгружено» в заявке и сколько отгружено на деле (строки текущих ревизий живых отгрузок, записанные на эту строку при отгрузке). */
async function requestLines(requestId: string): Promise<{ qty: number; shipped: number }[]> {
  const res = await getDb().execute(sql`SELECT rl.qty::float8 AS qty, rl.shipped_qty::float8 AS shipped FROM request_lines rl WHERE rl.request_id = ${requestId}::uuid ORDER BY rl.qty DESC`);
  return res.rows as { qty: number; shipped: number }[];
}

/** Строки отгрузки в порядке документа — так их шлёт форма исправления `/doc/[id]/correct`; какая строка заявки первая, решает случайный uuid. */
async function shipmentLines(documentId: string): Promise<{ productId: string; qty: number; requestLineId: string; ordered: number }[]> {
  const res = await getDb().execute(sql`SELECT dl.product_id AS "productId", dl.qty::float8 AS qty, dl.request_line_id AS "requestLineId", rl.qty::float8 AS ordered
    FROM document_lines dl JOIN documents d ON d.id = dl.document_id AND d.current_revision = dl.revision JOIN request_lines rl ON rl.id = dl.request_line_id
    WHERE dl.document_id = ${documentId}::uuid ORDER BY dl.line_no`);
  return res.rows as { productId: string; qty: number; requestLineId: string; ordered: number }[];
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
});

describe('АУДИТ goods: исправление отгрузки по заявке с двумя строками одного товара', () => {
  it('склад отгрузил обе строки полностью и исправил отгрузку, не меняя количеств — обе строки заявки остаются закрытыми', async () => {
    const request = must(await createRequest(w.ctx.rest1, { idempotencyKey: randomUUID(), urgent: false, urgentReason: null, note: null,
      lines: [{ productId: w.products.rice, qty: 10 }, { productId: w.products.rice, qty: 5 }] }));
    const list = must(await getPickList(w.ctx.warehouse, { requestId: request.requestId }));
    const shipped = must(await ship(w.ctx.warehouse, { idempotencyKey: randomUUID(), kind: 'by_request', requestId: request.requestId, toLocationId: w.loc.rest1,
      reasonCode: null, reasonText: null, photoIds: [], carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: true,
      clientCreatedAt: T0.toISOString(), lines: list.lines.map((l) => ({ productId: l.productId, requestLineId: l.requestLineId, qty: l.remaining })) }));
    expect(await requestLines(request.requestId)).toEqual([{ qty: 10, shipped: 10 }, { qty: 5, shipped: 5 }]);

    must(await correctTransfer(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: shipped.documentId, expectedRevision: 1, reason: 'опечатка в примечании',
      lines: (await shipmentLines(shipped.documentId)).map((l) => ({ productId: l.productId, qty: l.qty })) }));

    expect(await requestLines(request.requestId)).toEqual([{ qty: 10, shipped: 10 }, { qty: 5, shipped: 5 }]);
    expect(must(await getRequest(w.ctx.rest1, { requestId: request.requestId })).status).toBe('done');
  });

  it('склад убрал из отгрузки одну из двух строк одного товара — «отгружено» снято с её строки заявки, а не с первой попавшейся', async () => {
    const request = must(await createRequest(w.ctx.rest1, { idempotencyKey: randomUUID(), urgent: false, urgentReason: null, note: null,
      lines: [{ productId: w.products.rice, qty: 10 }, { productId: w.products.rice, qty: 5 }] }));
    const list = must(await getPickList(w.ctx.warehouse, { requestId: request.requestId }));
    const shipped = must(await ship(w.ctx.warehouse, { idempotencyKey: randomUUID(), kind: 'by_request', requestId: request.requestId, toLocationId: w.loc.rest1,
      reasonCode: null, reasonText: null, photoIds: [], carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: true,
      clientCreatedAt: T0.toISOString(), lines: list.lines.map((l) => ({ productId: l.productId, requestLineId: l.requestLineId, qty: l.remaining })) }));
    const [removed, kept] = await shipmentLines(shipped.documentId);

    must(await correctTransfer(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: shipped.documentId, expectedRevision: 1, reason: 'одну строку не повезли',
      lines: [{ productId: kept.productId, qty: kept.qty, requestLineId: kept.requestLineId }] }));

    expect(await requestLines(request.requestId)).toEqual([removed, kept].sort((a, b) => b.ordered - a.ordered)
      .map((l) => ({ qty: l.ordered, shipped: l === kept ? l.qty : 0 })));
    expect(await shipmentLines(shipped.documentId)).toEqual([kept]);
  });
});
