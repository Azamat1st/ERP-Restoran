// АУДИТ (goods), инвариант 10: дубль запроса — два одинаковых одновременных запроса с одним ключом идемпотентности (повтор сети, прокси,
// очереди; одна вкладка шлёт server actions строго по очереди, двойным нажатием этого не получить) — даёт одну запись, а движения остатка
// пишутся один раз. Сверка — независимым SQL по documents / document_lines / stock_movements.
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { createProduct } from '@/domain/catalog';
import type { Ctx, Id } from '@/domain/platform/types';
import { recordCutting, recordProduction, saveRecipe } from '@/domain/production';
import { submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet, receiveUnplanned } from '@/domain/receiving';
import { deactivateRestWorker, fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { addProductionCex, setMeatParts, type MeatParts, type ProductionCex } from '@/testkit/productionWorld';

type Res = { ok: boolean; error?: { code: string; messageKey?: string } };
const T0 = new Date('2026-12-04T07:40:00Z');
const ROUNDS = 6;
let w: World;
let parts: MeatParts;
let pc: ProductionCex;
let recipeId: Id;

async function rows<T>(query: SQL): Promise<T[]> {
  return (await getDb().execute(query)).rows as T[];
}

/** Движения каждого живого документа = строки его текущей ревизии × правило вида; расхождения — строками. */
async function movementMismatches(): Promise<string[]> {
  const off = await rows<{ number: string; type: string; mv: number; exp: number }>(sql`
    WITH mv AS (SELECT document_id, product_id, sum(qty_delta) AS q FROM stock_movements GROUP BY 1, 2),
    ex AS (SELECT d.id AS document_id, dl.product_id,
        sum(CASE WHEN d.type IN ('receipt', 'output') THEN dl.qty WHEN d.type IN ('cutting', 'production') THEN dl.direction * dl.qty ELSE -dl.qty END) AS q
      FROM documents d JOIN document_lines dl ON dl.document_id = d.id AND dl.revision = d.current_revision
      WHERE d.type NOT IN ('purchase', 'inventory') AND d.status <> 'cancelled' GROUP BY 1, 2)
    SELECT d.number, d.type, coalesce(mv.q, 0)::float8 AS mv, coalesce(ex.q, 0)::float8 AS exp
    FROM mv FULL JOIN ex USING (document_id, product_id) JOIN documents d ON d.id = coalesce(mv.document_id, ex.document_id)
    WHERE d.type <> 'inventory' AND coalesce(mv.q, 0) <> coalesce(ex.q, 0) ORDER BY d.number`);
  return off.map((r) => `${r.type} ${r.number}: движения ${r.mv}, по строкам документа ${r.exp}`);
}

const docsWithKey = async (key: string) => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM documents WHERE idempotency_key LIKE ${`${key}%`}`))[0].n;
const codeOf = (r: PromiseSettledResult<Res>) => (r.status === 'rejected' ? `THROW ${String((r.reason as Error)?.message).slice(0, 120)}` : r.value.ok ? 'OK' : r.value.error!.code);

/** Один и тот же запрос дважды одновременно, `ROUNDS` раз с новым ключом; возвращает первое расхождение с ожидаемым. */
async function twice(send: (key: string) => Promise<Res>, rounds = ROUNDS): Promise<{ outcomes: string[]; documents: number; mismatches: string[] }> {
  for (let round = 0; round < rounds; round += 1) {
    const key = randomUUID();
    const settled = await Promise.allSettled([send(key), send(key)]);
    const result = { outcomes: settled.map(codeOf), documents: await docsWithKey(key), mismatches: await movementMismatches() };
    if (result.mismatches.length > 0 || result.outcomes.some((o) => o !== 'OK')) return result;
  }
  return { outcomes: ['OK', 'OK'], documents: 1, mismatches: [] };
}

/** Закупка туши в цех и приёмка — партия сырья. */
async function receiveCarcass(): Promise<Id> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const purchase = await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.cex,
    invoiceNumber: null, noReceipt: false, receiptTotal: 40 * 70_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.lambCarcass, qty: 40, pieces: 2, unit: null, pricePerUnit: 70_000, priceConfirmed: true }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() });
  if (!purchase.ok) throw new Error(JSON.stringify(purchase));
  const sheet = await getBlindSheet(w.ctx.cex, { documentId: purchase.data.documentId });
  if (!sheet.ok) throw new Error(JSON.stringify(sheet));
  const receipt = await confirmReceipt(w.ctx.cex, { idempotencyKey: randomUUID(), documentId: purchase.data.documentId, photoIds: [], clientCreatedAt: T0.toISOString(),
    lines: sheet.data.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: null, pieceWeights: [20, 20] })) });
  if (!receipt.ok) throw new Error(JSON.stringify(receipt));
  return receipt.data.receiptId;
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
  parts = await setMeatParts(w);
  pc = await addProductionCex(w);
  const made = await createProduct(w.ctx.admin, { idempotencyKey: randomUUID(), name: '[аудит] Выпечка', group: null, baseUnit: 'pcs', packUnits: [], isMeat: false,
    hasPieces: false, supplyLocationId: pc.loc });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const recipe = await saveRecipe(w.ctx.admin, { idempotencyKey: randomUUID(), productId: made.data.id, outputQty: 100,
    lines: [{ productId: w.products.rice, qty: 2 }, { productId: w.products.lambMeat, qty: 5 }] });
  if (!recipe.ok) throw new Error(JSON.stringify(recipe));
  recipeId = recipe.data.id;
});

describe('АУДИТ goods: дубль запроса (тот же ключ, два запроса одновременно) — движения один раз', () => {
  const cutting = (ctx: Ctx, key: string, receiptId: Id | null, rawQty = 10) => recordCutting(ctx, { idempotencyKey: key, clientCreatedAt: T0.toISOString(), receiptId,
    rawProductId: w.products.lambCarcass, rawQty, parts: [{ productId: parts.meat, qty: rawQty * 0.7 }, { productId: parts.bones, qty: rawQty * 0.1 }],
    overdraftConfirmed: true });

  it('разделка без партии: дубль запроса не списывает сырьё дважды', async () => {
    const r = await twice((key) => cutting(w.ctx.cex, key, null));
    expect(r).toEqual({ outcomes: ['OK', 'OK'], documents: 1, mismatches: [] });
  });

  it('разделка из партии приёмки: дубль запроса не списывает сырьё дважды, а дубль разделки остатка партии — повтор, а не отказ', async () => {
    const receiptId = await receiveCarcass(); // партия 40 кг
    const r = await twice((key) => cutting(w.ctx.cex, key, receiptId, 5)); // ROUNDS × 5 = 30 кг
    expect(r).toEqual({ outcomes: ['OK', 'OK'], documents: 1, mismatches: [] });
    // Остаток партии целиком: второй запрос ждёт блокировку партии и после первого видит её пустой — «больше остатка партии» ему не ответ.
    const rest = await twice((key) => cutting(w.ctx.cex, key, receiptId, 10), 1);
    expect(rest).toEqual({ outcomes: ['OK', 'OK'], documents: 1, mismatches: [] });
  });

  it('выпуск по рецепту: дубль запроса не приходует продукцию и не списывает сырьё дважды', async () => {
    const r = await twice((key) => recordProduction(pc.ctx, { idempotencyKey: key, clientCreatedAt: T0.toISOString(), recipeId, outputQty: 100, outputUnit: null,
      consumption: [{ productId: w.products.rice, qty: 2 }, { productId: w.products.lambMeat, qty: 5 }], workerId: null, overdraftConfirmed: true }));
    expect(r).toEqual({ outcomes: ['OK', 'OK'], documents: 1, mismatches: [] });
  });

  it('приход без заказа: дубль запроса не приходует товар дважды', async () => {
    const r = await twice((key) => receiveUnplanned(w.ctx.cex, { idempotencyKey: key, supplierId: w.suppliers.meatYard, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: [{ lineId: null, productId: w.products.lambMeat, qty: 10 }] }));
    expect(r.mismatches).toEqual([]);
    expect(r.outcomes).toEqual(['OK', 'OK']);
  });
});
