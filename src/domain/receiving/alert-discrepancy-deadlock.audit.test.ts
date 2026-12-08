// АУДИТ (goods), инвариант 10: решение по расхождению (тревога → расхождение) и исправление той же приёмки (расхождение → тревога)
// брали две строки в обратном порядке. Одновременно — взаимная блокировка: один из двух получал исключение 40P01 вместо Result.
// Верно: оба начинают с документа тревоги (источник первым), и опоздавший получает обычный ответ.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { act } from '@/domain/alerts';
import { withTx } from '@/domain/platform';
import { submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, correctReceipt, getBlindSheet, setDiscrepancyReasons } from '@/domain/receiving';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';

let w: World;
const T0 = new Date('2026-12-04T07:40:00Z');
type Res = { ok: boolean; error?: { code: string; messageKey?: string } };
const must = <T>(r: { ok: true; data: T } | { ok: false }): T => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const outcome = (r: PromiseSettledResult<Res>) => (r.status === 'rejected'
  ? `THROW ${String((r.reason as { cause?: { code?: string } })?.cause?.code ?? '')} ${String((r.reason as Error)?.message).replace(/\s+/g, ' ').slice(0, 90)}`
  : r.value.ok ? 'OK' : r.value.error!.code);

/** Закупка 50 кг риса в ресторан 1, принято 45 кг: открытое расхождение с причиной и тревога учредителю. */
async function shortReceipt(): Promise<{ receiptId: string; alertId: string; discrepancyId: string }> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const purchase = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.rest1,
    invoiceNumber: null, noReceipt: false, receiptTotal: 200_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty: 50, unit: null, pricePerUnit: 4_000, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
    clientCreatedAt: T0.toISOString() })).documentId;
  const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId: purchase }));
  const receiptId = must(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId: purchase, photoIds: [], clientCreatedAt: T0.toISOString(),
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 45 })) })).receiptId;
  const found = await getDb().execute(sql`SELECT dc.id::text AS discrepancy_id, a.id::text AS alert_id FROM discrepancies dc
    JOIN alerts a ON a.type = 'receipt_discrepancy' AND a.document_id = dc.incoming_document_id WHERE dc.receipt_id = ${receiptId}::uuid AND dc.status = 'open'`);
  const row = found.rows[0] as { discrepancy_id: string; alert_id: string };
  must(await setDiscrepancyReasons(w.ctx.admin, { discrepancyId: row.discrepancy_id, lines: [{ productId: w.products.rice, reasonCode: 'short_weight' }] }));
  return { receiptId, alertId: row.alert_id, discrepancyId: row.discrepancy_id };
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
});

/** Сколько сессий этой базы сейчас ждут блокировку. */
async function waiting(): Promise<number> {
  const res = await getDb().execute(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
  return (res.rows[0] as { n: number }).n;
}
async function untilWaiting(n: number): Promise<void> {
  for (let i = 0; i < 100 && (await waiting()) < n; i += 1) await new Promise((r) => setTimeout(r, 20));
}

describe('АУДИТ goods: решение по расхождению и исправление приёмки одновременно', () => {
  it('приёмщик правит причины, учредитель исправляет приёмку, второй учредитель решает тревогу — все трое получают ответ, а не сбой', async () => {
    const { receiptId, alertId, discrepancyId } = await shortReceipt();
    // Третья обычная команда держит строку расхождения (так делает setDiscrepancyReasons: FOR UPDATE) — здесь её роль играет сессия с той же блокировкой.
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const holder = withTx(async (tx) => {
      await tx.execute(sql`SELECT 1 FROM discrepancies WHERE id = ${discrepancyId}::uuid FOR UPDATE`);
      await gate;
    });
    await untilWaiting(0);
    await new Promise((r) => setTimeout(r, 100));
    const correcting = correctReceipt(w.ctx.admin2, { idempotencyKey: randomUUID(), receiptId, expectedRevision: 1, reason: 'пересчитали',
      lines: [{ lineId: null, productId: w.products.rice, qty: 46 }] });
    await untilWaiting(1); // исправление дошло до строки расхождения и ждёт
    const acting = act(w.ctx.admin, { alertId, actionId: 'write_off', comment: 'списать' });
    await untilWaiting(2); // решение тоже ждёт: документ тревоги держит исправление
    release();
    await holder;
    const outcomes = (await Promise.allSettled<Res>([correcting, acting])).map(outcome);
    expect(outcomes.filter((o) => o.startsWith('THROW'))).toEqual([]);
    // Исправление прошло первым и само закрыло тревогу прежнего расхождения — решению по ней отвечают «уже закрыта».
    expect(outcomes).toEqual(['OK', 'CONFLICT']);
  });
});
