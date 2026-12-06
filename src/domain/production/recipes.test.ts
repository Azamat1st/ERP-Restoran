// Круг 3, часть A1 (решения 5.1–5.2, 7): справочник рецептов — учредитель правит, приёмщик производственного цеха видит.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { changeLog } from '@/db/schema';
import { createProduct } from '@/domain/catalog';
import type { Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { deactivateRestWorker, fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { addProductionCex, type ProductionCex } from '@/testkit/productionWorld';
import { getRecipe, listRecipes, saveRecipe, setRecipeActive } from './index';

let w: World;
let pc: ProductionCex;
let pastry: Id;
const T0 = new Date('2026-12-04T07:40:00Z');
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const code = (r: { ok: boolean; error?: { code: string; messageKey?: string } }) => (r.ok ? 'OK' : r.error!.code);
const recipe = (over: Partial<{ key: string; id: Id; productId: Id; outputQty: number; lines: { productId: Id; qty: number }[] }> = {}) =>
  saveRecipe(w.ctx.admin, { idempotencyKey: over.key ?? randomUUID(), id: over.id ?? null, productId: over.productId ?? pastry, outputQty: over.outputQty ?? 100,
    lines: over.lines ?? [{ productId: w.products.rice, qty: 2 }, { productId: w.products.lambMeat, qty: 5 }], note: null });

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
  pc = await addProductionCex(w);
  pastry = data(await createProduct(w.ctx.admin, { idempotencyKey: randomUUID(), name: '[тест] Выпечка 1', group: null, baseUnit: 'pcs', packUnits: [],
    isMeat: false, hasPieces: false, supplyLocationId: pc.loc })).id;
});

describe('рецепты: права (решение 7)', () => {
  it('учредитель создаёт; приёмщик производственного цеха видит список и состав, правка — FORBIDDEN; управляющий и гл. бухгалтер — FORBIDDEN', async () => {
    const { id } = data(await recipe());
    const seen = data(await listRecipes(pc.ctx, {}));
    expect(seen.map((r) => [r.productName, r.outputQty, r.lines.map((l) => [l.productId, l.qty])])).toEqual([
      ['[тест] Выпечка 1', 100, [[w.products.rice, 2], [w.products.lambMeat, 5]]]]);
    expect(data(await getRecipe(pc.ctx, { id })).lines).toHaveLength(2);
    expect(code(await saveRecipe(pc.ctx, { idempotencyKey: randomUUID(), productId: pastry, outputQty: 10, lines: [{ productId: w.products.rice, qty: 1 }] }))).toBe('FORBIDDEN');
    expect(code(await setRecipeActive(pc.ctx, { id, active: false }))).toBe('FORBIDDEN');
    expect(code(await listRecipes(w.ctx.rest1, {}))).toBe('FORBIDDEN');
    expect(code(await getRecipe(w.ctx.rest1, { id }))).toBe('FORBIDDEN');
    expect(code(await saveRecipe(w.ctx.chief, { idempotencyKey: randomUUID(), productId: pastry, outputQty: 10, lines: [{ productId: w.products.rice, qty: 1 }] }))).toBe('FORBIDDEN');
  });
});

describe('рецепты: проверки и повтор (решение 5.2)', () => {
  it('рецепт без строк, строка = выпуску, повтор товара — VALIDATION', async () => {
    const empty = await recipe({ lines: [] });
    expect(code(empty)).toBe('VALIDATION');
    const self = await recipe({ lines: [{ productId: pastry, qty: 1 }] });
    expect(!self.ok && self.error.fields).toEqual({ 'lines.0.productId': 'production.recipe.err.lineIsOutput' });
    const twice = await recipe({ lines: [{ productId: w.products.rice, qty: 1 }, { productId: w.products.rice, qty: 2 }] });
    expect(!twice.ok && twice.error.fields).toEqual({ 'lines.1.productId': 'production.recipe.err.lineRepeat' });
    expect(data(await listRecipes(w.ctx.admin, {}))).toEqual([]);
  });

  it('упаковка переводится в базовую единицу: выход 2 лотка по 10 шт = 20 шт, рис 1 мешок по 25 кг = 25 кг; чужая упаковка — отказ', async () => {
    const tray = data(await createProduct(w.ctx.admin, { idempotencyKey: randomUUID(), name: '[тест] Выпечка 2', group: null, baseUnit: 'pcs',
      packUnits: [{ name: 'лоток', factor: 10 }], isMeat: false, hasPieces: false, supplyLocationId: pc.loc })).id;
    const { id } = data(await saveRecipe(w.ctx.admin, { idempotencyKey: randomUUID(), productId: tray, outputQty: 2, outputUnit: 'лоток',
      lines: [{ productId: w.products.rice, qty: 1, unit: 'мешок' }, { productId: w.products.lambMeat, qty: 5, unit: null }] }));
    const saved = data(await getRecipe(w.ctx.admin, { id }));
    expect([saved.outputQty, saved.lines.map((l) => l.qty)]).toEqual([20, [25, 5]]);
    const alien = await saveRecipe(w.ctx.admin, { idempotencyKey: randomUUID(), id, productId: tray, outputQty: 2, outputUnit: 'мешок',
      lines: [{ productId: w.products.lambMeat, qty: 1, unit: 'лоток' }] });
    expect(!alien.ok && alien.error.fields).toEqual({ outputQty: 'errors.field.invalid', 'lines.0.qty': 'errors.field.invalid' });
  });

  it('повтор ключа тем же автором — тот же рецепт с replayed; второй действующий рецепт на товар — CONFLICT', async () => {
    const key = randomUUID();
    const first = await recipe({ key });
    const again = await recipe({ key });
    expect(again.ok && again.data.id).toBe(first.ok && first.data.id);
    expect(again.ok && again.replayed).toBe(true);
    const second = await recipe();
    expect(!second.ok && [second.error.code, second.error.messageKey]).toEqual(['CONFLICT', 'production.recipe.err.productTaken']);
    expect(data(await listRecipes(w.ctx.admin, {}))).toHaveLength(1);
  });

  it('исправление заменяет строки целиком и пишет change_log; убранный рецепт освобождает товар, вернуть старый — CONFLICT', async () => {
    const { id } = data(await recipe());
    data(await recipe({ id, outputQty: 50, lines: [{ productId: w.products.milk, qty: 3 }] }));
    const fixed = data(await getRecipe(w.ctx.admin, { id }));
    expect([fixed.outputQty, fixed.lines.map((l) => [l.productId, l.qty])]).toEqual([50, [[w.products.milk, 3]]]);
    const changes = await getDb().select().from(changeLog).where(eq(changeLog.entityId, id));
    expect(changes.map((c) => c.action).sort()).toEqual(['create', 'update']);
    data(await setRecipeActive(w.ctx.admin, { id, active: false }));
    expect(data(await listRecipes(pc.ctx, { activeOnly: true }))).toEqual([]);
    data(await recipe());
    const back = await setRecipeActive(w.ctx.admin, { id, active: true });
    expect(!back.ok && back.error.messageKey).toBe('production.recipe.err.productTaken');
  });
});

describe('рецепты: себестоимость «по рецепту сейчас»', () => {
  it('учредителю — Σ(строка × цена оценки) / выход; приёмщику цеха денег нет', async () => {
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    const purchase = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard,
      toLocationId: pc.loc, invoiceNumber: null, noReceipt: false, receiptTotal: 20 * 10_000 + 10 * 70_000, totalMismatchReason: null, deliveryDate: null,
      deliveryNote: null, lines: [{ productId: w.products.rice, qty: 20, pieces: null, unit: null, pricePerUnit: 10_000, priceConfirmed: true },
        { productId: w.products.lambMeat, qty: 10, pieces: null, unit: null, pricePerUnit: 70_000, priceConfirmed: true }],
      photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
    const sheet = data(await getBlindSheet(pc.ctx, { documentId: purchase }));
    data(await confirmReceipt(pc.ctx, { idempotencyKey: randomUUID(), documentId: purchase, photoIds: [], clientCreatedAt: T0.toISOString(),
      lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: l.productId === w.products.rice ? 20 : 10, pieceWeights: null })) }));
    const { id } = data(await recipe());
    // (2 × 10 000 + 5 × 70 000) / 100 = 3 700
    expect(data(await getRecipe(w.ctx.admin, { id })).estUnitCost).toBe(3_700);
    expect(data(await getRecipe(pc.ctx, { id })).estUnitCost).toBeUndefined();
  });
});
