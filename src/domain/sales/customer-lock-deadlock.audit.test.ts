// АУДИТ (goods), инвариант 10: новая отгрузка покупателю и приёмка/отмена другой его отгрузки с той же точки — два разных одновременных запроса.
// Строку покупателя блокируют FOR UPDATE (sales/debts.ts lockCustomer) после вставки документа со ссылкой на него и после блокировки остатка точки.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { withTx } from '@/domain/platform';
import { acceptSale, createSale } from '@/domain/sales';
import { deactivateRestWorker, fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { addSalesWorld, type SalesWorld } from '@/testkit/salesWorld';

let w: World;
let s: SalesWorld;
const T0 = new Date('2026-12-04T07:40:00Z');
type Res = { ok: boolean; error?: { code: string; messageKey?: string } };
const must = <T>(r: { ok: true; data: T } | { ok: false }): T => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const outcome = (r: PromiseSettledResult<Res>) => (r.status === 'rejected'
  ? `THROW ${String((r.reason as { cause?: { code?: string } })?.cause?.code ?? '')} ${String((r.reason as Error)?.message).replace(/\s+/g, ' ').slice(0, 90)}`
  : r.value.ok ? 'OK' : `${r.value.error!.code} ${r.value.error!.messageKey ?? ''}`.trim());
const sale = () => createSale(w.ctx.warehouse, { idempotencyKey: randomUUID(), customerId: s.customerId, carrierText: 'аудит', note: null, overdraftConfirmed: true,
  clientCreatedAt: T0.toISOString(), lines: [{ productId: w.products.rice, qty: 10 }] });

/** Сколько сессий этой базы сейчас ждут блокировку. */
async function waiting(): Promise<number> {
  const res = await getDb().execute(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
  return (res.rows[0] as { n: number }).n;
}
async function untilWaiting(n: number): Promise<void> {
  for (let i = 0; i < 100 && (await waiting()) < n; i += 1) await new Promise((r) => setTimeout(r, 20));
}

/**
 * Первая команда и вторая стартуют, пока третья обычная запись по складу (её роль играет сессия с блокировкой остатка точки, как у любого
 * списания или отгрузки) ещё не закончилась: порядок прихода к блокировкам становится определённым, без подбора момента.
 */
async function afterBusyWarehouse(first: () => Promise<Res>, second: () => Promise<Res>): Promise<string[]> {
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const holder = withTx(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7001, hashtext(${w.loc.warehouse}))`);
    await gate;
  });
  await new Promise((r) => setTimeout(r, 100));
  const a = first();
  await untilWaiting(1);
  const b = second();
  await untilWaiting(2);
  release();
  await holder;
  return (await Promise.allSettled([a, b])).map(outcome);
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
  s = await addSalesWorld(w);
});

describe('АУДИТ goods: одновременные записи по одному покупателю', () => {
  it('склад вносит приёмку покупателем и тут же оформляет ему новую отгрузку, пока идёт другая запись по складу — обе записи сделаны', async () => {
    const first = must(await sale()).documentId;
    const photo = await fakePhoto(w.ctx.warehouse);
    const outcomes = await afterBusyWarehouse(
      () => acceptSale(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: first, expectedRevision: 1, acceptedOn: '2026-12-04',
        lines: [{ productId: w.products.rice, qty: 9 }], photoFileId: photo, clientCreatedAt: T0.toISOString() }),
      sale);
    expect(outcomes).toEqual(['OK', 'OK']);
  });
});
