// Круг 3, часть A1 (решения 5.3–5.4, 2.6): выпуск по рецепту — сырьё по факту, норма в событии, себестоимость, «Отменить запись».
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { documentEvents, recipeLines, recipes } from '@/db/schema';
import { createProduct, updateLocation } from '@/domain/catalog';
import { getBalance, getDocument } from '@/domain/ledger';
import { cancelRecent, startInventory, writeOff } from '@/domain/movement';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { submitPurchase } from '@/domain/purchasing';
import { getValuationPrice } from '@/domain/purchasing/prices';
import { confirmReceipt, getBlindSheet } from '@/domain/receiving';
import { exportReport, runReport } from '@/domain/reports';
import { deactivateRestWorker, fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { addProductionCex, type ProductionCex } from '@/testkit/productionWorld';
import { getProductionSummary, recordProduction, saveRecipe, setRecipeActive, type ProductionRunSummary, type ProductionSnapshot } from './index';

let w: World;
let pc: ProductionCex;
let pastry: Id;
let recipeId: Id;
const T0 = new Date('2026-12-04T07:40:00Z');
const RICE = 10_000;
const MEAT = 70_000;
const data = <T>(r: { ok: true; data: T } | { ok: false }) => { if (!r.ok) throw new Error(JSON.stringify(r)); return r.data; };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);
const qty = (locationId: Id, productId: Id) => withTx(async (tx) => (await getBalance(tx, { locationId, productId })).qty);
const run = (ctx: Ctx, outputQty: number, consumption: { productId: Id; qty: number; unit?: string | null }[],
  over: Partial<{ key: string; recipeId: Id; workerId: Id | null; overdraft: boolean; outputUnit: string | null }> = {}) =>
  recordProduction(ctx, { idempotencyKey: over.key ?? randomUUID(), clientCreatedAt: ctx.now.toISOString(), recipeId: over.recipeId ?? recipeId, outputQty,
    outputUnit: over.outputUnit ?? null, consumption, workerId: over.workerId ?? null, overdraftConfirmed: over.overdraft ?? false });
const createdSnapshot = async (documentId: Id) => ((await getDb().select({ data: documentEvents.data }).from(documentEvents)
  .where(and(eq(documentEvents.documentId, documentId), eq(documentEvents.kind, 'created'))))[0].data as { production: ProductionSnapshot }).production;
/** Время «Сохранить» на телефоне — любое ISO-время, домен его только записывает. */
const CLIENT_AT = '2026-12-04T08:00:00.000Z';
const fact = (rice: number, meat: number) => [{ productId: w.products.rice, qty: rice }, { productId: w.products.lambMeat, qty: meat }];

/** Закупка в производственный цех: рис 20 кг по 10 000, баранина 10 кг по 70 000; приёмка приёмщиком цеха. */
async function stockUp(): Promise<void> {
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const purchase = data(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard,
    toLocationId: pc.loc, invoiceNumber: null, noReceipt: false, receiptTotal: 20 * RICE + 10 * MEAT, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, lines: [{ productId: w.products.rice, qty: 20, pieces: null, unit: null, pricePerUnit: RICE, priceConfirmed: true },
      { productId: w.products.lambMeat, qty: 10, pieces: null, unit: null, pricePerUnit: MEAT, priceConfirmed: true }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: T0.toISOString() })).documentId;
  const sheet = data(await getBlindSheet(pc.ctx, { documentId: purchase }));
  data(await confirmReceipt(pc.ctx, { idempotencyKey: randomUUID(), documentId: purchase, photoIds: [], clientCreatedAt: T0.toISOString(),
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: l.productId === w.products.rice ? 20 : 10, pieceWeights: null })) }));
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  await deactivateRestWorker(w);
  w.setNow(T0);
  pc = await addProductionCex(w);
  pastry = data(await createProduct(w.ctx.admin, { idempotencyKey: randomUUID(), name: '[тест] Выпечка 1', group: null, baseUnit: 'pcs', packUnits: [{ name: 'лоток', factor: 10 }],
    isMeat: false, hasPieces: false, supplyLocationId: pc.loc })).id;
  // На 100 шт: рис 2 кг, баранина 5 кг.
  recipeId = data(await saveRecipe(w.ctx.admin, { idempotencyKey: randomUUID(), productId: pastry, outputQty: 100,
    lines: [{ productId: w.products.rice, qty: 2 }, { productId: w.products.lambMeat, qty: 5 }] })).id;
  await stockUp();
});

describe('выпуск по рецепту (решение 5.3)', () => {
  it('сырьё уходит по факту, выпуск приходит с себестоимостью Σ(факт × цена) / сделано; норма — в событии', async () => {
    const r = data(await run(pc.ctx, 50, fact(1.2, 2.5), { workerId: pc.workerId }));
    expect([await qty(pc.loc, pastry), await qty(pc.loc, w.products.rice), await qty(pc.loc, w.products.lambMeat)]).toEqual([50, 18.8, 7.5]);
    const doc = data(await getDocument(w.ctx.admin, { id: r.documentId }));
    expect(doc.type).toBe('production');
    // (1,2 × 10 000 + 2,5 × 70 000) / 50 = 187 000 / 50 = 3 740
    expect(doc.lines.map((l) => [l.productId, l.direction, l.qty, l.pricePerUnit])).toEqual([
      [pastry, 1, 50, 3_740], [w.products.rice, -1, 1.2, RICE], [w.products.lambMeat, -1, 2.5, MEAT]]);
    const [created] = await getDb().select({ data: documentEvents.data }).from(documentEvents)
      .where(and(eq(documentEvents.documentId, r.documentId), eq(documentEvents.kind, 'created')));
    expect((created.data as { production: unknown }).production).toEqual({ recipeId, recipeOutputQty: 100, outputQty: 50, costIncomplete: false,
      norm: [{ productId: w.products.rice, qty: 1 }, { productId: w.products.lambMeat, qty: 2.5 }] });
    expect(await withTx((tx) => getValuationPrice(tx, { productId: pastry, at: w.ctx.admin.now }))).toBe(3_740);
  });

  it('карточка: факт против нормы по каждой строке; себестоимость — только учредителю', async () => {
    const r = data(await run(pc.ctx, 50, fact(1.2, 2.5)));
    const admin = data(await getProductionSummary(w.ctx.admin, { documentId: r.documentId })) as ProductionRunSummary;
    expect([admin.kind, admin.outputQty, admin.unitCost, admin.totalCost]).toEqual(['production', 50, 3_740, 187_000]);
    expect(admin.lines.map((l) => [l.productId, l.qty, l.normQty])).toEqual([[w.products.rice, 1.2, 1], [w.products.lambMeat, 2.5, 2.5]]);
    const own = data(await getProductionSummary(pc.ctx, { documentId: r.documentId })) as ProductionRunSummary;
    expect([own.unitCost, own.totalCost, own.missingPrice]).toEqual([undefined, undefined, undefined]);
  });

  it('правка рецепта после выпуска не меняет карточку выпуска: норма — из снимка', async () => {
    const r = data(await run(pc.ctx, 50, fact(1.2, 2.5)));
    data(await saveRecipe(w.ctx.admin, { idempotencyKey: randomUUID(), id: recipeId, productId: pastry, outputQty: 10,
      lines: [{ productId: w.products.rice, qty: 3 }, { productId: w.products.milk, qty: 1 }] }));
    const s = data(await getProductionSummary(w.ctx.admin, { documentId: r.documentId })) as ProductionRunSummary;
    expect(s.lines.map((l) => [l.productId, l.qty, l.normQty])).toEqual([[w.products.rice, 1.2, 1], [w.products.lambMeat, 2.5, 2.5]]);
  });

  it('у сырья нет цены — себестоимость пустая, на карточке «нет цены у …»', async () => {
    const r = data(await run(pc.ctx, 10, [...fact(0.2, 0.5), { productId: w.products.milk, qty: 1 }], { overdraft: true }));
    const doc = data(await getDocument(w.ctx.admin, { id: r.documentId }));
    expect(doc.lines[0].pricePerUnit).toBeNull();
    const s = data(await getProductionSummary(w.ctx.admin, { documentId: r.documentId })) as ProductionRunSummary;
    expect([s.costIncomplete, s.unitCost, s.missingPrice]).toEqual([true, null, ['Молоко']]);
  });

  it('учредитель за производственный цех — да; мясной цех, ресторан, гл. бухгалтер — FORBIDDEN', async () => {
    expect(code(await run({ ...w.ctx.admin, actingLocationId: pc.loc }, 10, fact(0.2, 0.5)))).toBe('OK');
    expect(code(await run(w.ctx.cex, 10, fact(0.2, 0.5)))).toBe('FORBIDDEN');
    expect(code(await run({ ...w.ctx.admin, actingLocationId: w.loc.cex }, 10, fact(0.2, 0.5)))).toBe('FORBIDDEN');
    expect(code(await run(w.ctx.rest1, 10, fact(0.2, 0.5)))).toBe('FORBIDDEN');
    expect(code(await run(w.ctx.chief, 10, fact(0.2, 0.5)))).toBe('FORBIDDEN');
  });

  it('повтор ключа тем же автором — тот же документ с replayed, остаток не задвоен', async () => {
    const key = randomUUID();
    const first = data(await run(pc.ctx, 50, fact(1, 2.5), { key }));
    const again = await run(pc.ctx, 50, fact(1, 2.5), { key });
    expect(again.ok && [again.data.documentId, again.replayed]).toEqual([first.documentId, true]);
    expect(await qty(pc.loc, pastry)).toBe(50);
  });

  it('тот же ключ у другого автора — CONFLICT, второй выпуск не записан', async () => {
    const key = randomUUID();
    data(await run(pc.ctx, 50, fact(1, 2.5), { key }));
    const other = await run({ ...w.ctx.admin, actingLocationId: pc.loc }, 10, fact(0.2, 0.5), { key });
    expect(!other.ok && [other.error.code, other.error.messageKey]).toEqual(['CONFLICT', 'ledger.idempotencyKeyTaken']);
    expect(await qty(pc.loc, pastry)).toBe(50);
  });

  it('упаковка переводится в базовую единицу: 5 лотков по 10 шт = 50 шт, 0,04 мешка риса по 25 кг = 1 кг; чужая упаковка — отказ', async () => {
    const r = data(await run(pc.ctx, 5, [{ productId: w.products.rice, qty: 0.04, unit: 'мешок' }, { productId: w.products.lambMeat, qty: 2.5 }], { outputUnit: 'лоток' }));
    expect([await qty(pc.loc, pastry), await qty(pc.loc, w.products.rice)]).toEqual([50, 19]);
    const doc = data(await getDocument(w.ctx.admin, { id: r.documentId }));
    // (1 × 10 000 + 2,5 × 70 000) / 50 = 185 000 / 50 = 3 700
    expect(doc.lines.map((l) => [l.productId, l.qty, l.pricePerUnit])).toEqual([[pastry, 50, 3_700], [w.products.rice, 1, RICE], [w.products.lambMeat, 2.5, MEAT]]);
    const s = data(await getProductionSummary(w.ctx.admin, { documentId: r.documentId })) as ProductionRunSummary;
    expect([s.outputQty, s.lines[0].normQty]).toEqual([50, 1]);
    const alien = await run(pc.ctx, 5, [{ productId: w.products.lambMeat, qty: 1, unit: 'мешок' }], { outputUnit: 'лоток' });
    expect(!alien.ok && alien.error.fields).toEqual({ 'consumption.0.qty': 'errors.field.invalid' });
  });

  it('количество по единице товара до записи: 2,5 шт выпуска, 0,0004 шт выпуска и 0,0004 кг сырья — отказ; ничего не записано', async () => {
    const half = await run(pc.ctx, 2.5, fact(0.2, 0.5));
    expect(!half.ok && half.error.fields).toEqual({ outputQty: 'errors.field.integer' });
    const tiny = await run(pc.ctx, 0.0004, fact(0.2, 0.5));
    expect(!tiny.ok && tiny.error.code).toBe('VALIDATION');
    expect(!tiny.ok && Object.keys(tiny.error.fields ?? {})).toEqual(['outputQty']);
    const crumb = await run(pc.ctx, 10, fact(0.0004, 0.5));
    expect(!crumb.ok && Object.keys(crumb.error.fields ?? {})).toEqual(['consumption.0.qty']);
    expect([await qty(pc.loc, pastry), await qty(pc.loc, w.products.rice)]).toEqual([0, 20]);
  });

  it('выпуск во время незаписанной правки рецепта ждёт её и берёт выход и строки одной версии', async () => {
    let release!: () => void;
    let edited!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const ready = new Promise<void>((r) => { edited = r; });
    // Правка рецепта в своей транзакции (как saveRecipe): на 50 шт — рис 4 кг, баранина 5 кг; транзакция открыта до release().
    const editing = getDb().transaction(async (tx) => {
      await tx.select({ id: recipes.id }).from(recipes).where(eq(recipes.id, recipeId)).for('update');
      await tx.update(recipes).set({ outputQty: 50 }).where(eq(recipes.id, recipeId));
      await tx.update(recipeLines).set({ qty: 4 }).where(and(eq(recipeLines.recipeId, recipeId), eq(recipeLines.productId, w.products.rice)));
      edited();
      await gate;
    });
    await ready;
    const running = run(pc.ctx, 50, fact(1, 2.5));
    await new Promise((r) => setTimeout(r, 300));
    release();
    await editing;
    const snap = await createdSnapshot(data(await running).documentId);
    // Новая версия целиком: выход 50, норма на 50 — рис 4 × 50 / 50 = 4, баранина 5 × 50 / 50 = 5.
    expect([snap.recipeOutputQty, snap.norm.map((n) => n.qty)]).toEqual([50, [4, 5]]);
  });

  it('убранный рецепт, сырьё = выпуску, чужой сотрудник, перерасход без подтверждения — отказ; ничего не записано', async () => {
    const self = await run(pc.ctx, 10, [{ productId: pastry, qty: 1 }]);
    expect(!self.ok && self.error.fields).toEqual({ 'consumption.0.productId': 'production.run.err.lineIsOutput' });
    const worker = await run(pc.ctx, 10, fact(0.2, 0.5), { workerId: w.workers.cexWorkers[0].id });
    expect(!worker.ok && worker.error.fields).toEqual({ workerId: 'production.run.err.worker' });
    const over = await run(pc.ctx, 10, fact(25, 0.5));
    expect(!over.ok && over.error.messageKey).toBe('movement.ship.overdraft');
    data(await setRecipeActive(w.ctx.admin, { id: recipeId, active: false }));
    const gone = await run(pc.ctx, 10, fact(0.2, 0.5));
    expect(!gone.ok && gone.error.fields).toEqual({ recipeId: 'production.run.err.recipe' });
    expect(await qty(pc.loc, pastry)).toBe(0);
  });
});

describe('«Отменить запись» выпуска (решение 2.6)', () => {
  it('автор в окне отменяет: выпуск уходит, сырьё возвращается; отмена не зависит от вида цеха, сменённого после записи', async () => {
    const r = data(await run(pc.ctx, 50, fact(1.2, 2.5)));
    data(await updateLocation(w.ctx.admin, { id: pc.loc, cexKind: 'meat' }));
    data(await cancelRecent(pc.ctx, { documentId: r.documentId }));
    expect([await qty(pc.loc, pastry), await qty(pc.loc, w.products.rice), await qty(pc.loc, w.products.lambMeat)]).toEqual([0, 20, 10]);
    expect(data(await getDocument(w.ctx.admin, { id: r.documentId })).status).toBe('cancelled');
  });
});

describe('отчёт «Производство» (решение 8.1)', () => {
  const DAY = { from: '2026-12-04', to: '2026-12-04' };
  const OWN_CEX = '[тест] Производственный цех';
  /** Строки первого листа выгрузки без пустых ячеек. */
  const xlsxRows = async (ctx: Ctx) => {
    const file = data(await exportReport(ctx, { reportId: 'production', filters: { period: DAY } }));
    const chunks: Uint8Array[] = [];
    const reader = file.stream.getReader();
    for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
    return { fileName: file.fileName, sheet: wb.worksheets[0].name,
      rows: (wb.worksheets[0].getSheetValues() as unknown[][]).filter(Boolean).map((r) => r.filter((v) => v !== undefined && v !== null)) };
  };

  it('строка на каждый цех с видом: выпуск по себестоимости, передано, потери, остаток на конец по цене оценки', async () => {
    data(await run(pc.ctx, 100, fact(2, 5)));
    const report = data(await runReport(w.ctx.chief, { reportId: 'production', filters: { period: DAY } }));
    const row = report.rows.find((r) => r.id === pc.loc);
    // Выпуск 100 шт: рис 2 × 10 000 + баранина 5 × 70 000 = 370 000. Остаток: рис 18 × 10 000 + баранина 5 × 70 000 + выпечка 100 × 3 700.
    expect(row).toMatchObject({ cexKind: 'production', outputValue: 370_000, transferredValue: 0, lossValue: 0, closingValue: 900_000 });
    expect(report.rows.find((r) => r.id === w.loc.cex)).toMatchObject({ cexKind: 'meat', outputValue: 0 });
  });

  it('производственный цех без разделки — без единицы «кг»; списание без недостачи — «Минус» 0 без знака', async () => {
    data(await run(pc.ctx, 100, fact(2, 5)));
    const photo = await fakePhoto(pc.ctx);
    data(await writeOff(pc.ctx, { idempotencyKey: randomUUID(), lines: [{ productId: w.products.rice, qty: 1 }], reasonCode: 'spoiled', reasonText: null,
      photoIds: [photo], overdraftConfirmed: true, clientCreatedAt: CLIENT_AT }));
    const report = data(await runReport(w.ctx.chief, { reportId: 'production', filters: { period: DAY } }));
    const row = report.rows.find((r) => r.id === pc.loc);
    expect(row?.unit).toBeNull();
    expect(Math.abs(Number(row?.shortageValue))).toBe(0); // знак нуля снимает formatMoney (src/i18n/format.test.ts)
    expect(row?.writtenOffValue).toBeGreaterThan(0);
  });

  it('выгрузка .xlsx: лист «Производство», строка производственного цеха с выпуском 3 700 и остатком 9 000 в рублях', async () => {
    data(await run(pc.ctx, 100, fact(2, 5)));
    const file = await xlsxRows(w.ctx.chief);
    expect([file.fileName, file.sheet]).toEqual(['Производство_2026-12-04_2026-12-04.xlsx', 'Производство']);
    expect(file.rows.find((r) => r.includes(OWN_CEX))).toEqual(expect.arrayContaining([3_700, 9_000]));
    expect(code(await exportReport(w.ctx.rest1, { reportId: 'production', filters: { period: DAY } }))).toBe('FORBIDDEN');
  });

  it('слепой подсчёт: пока в цехе инвентаризация, его «Остаток на конец» пуст у гл. бухгалтера — строка, итог и xlsx; учредитель видит', async () => {
    data(await run(pc.ctx, 100, fact(2, 5)));
    data(await startInventory(pc.ctx, { idempotencyKey: randomUUID() }));
    const chief = data(await runReport(w.ctx.chief, { reportId: 'production', filters: { period: DAY } }));
    const admin = data(await runReport(w.ctx.admin, { reportId: 'production', filters: { period: DAY } }));
    expect(chief.rows.find((r) => r.id === pc.loc)).toMatchObject({ outputValue: 370_000, closingValue: null });
    expect(admin.rows.find((r) => r.id === pc.loc)).toMatchObject({ closingValue: 900_000 });
    expect(Number(admin.totals?.closingValue) - Number(chief.totals?.closingValue ?? 0)).toBe(900_000);
    const own = (await xlsxRows(w.ctx.chief)).rows.find((r) => r.includes(OWN_CEX));
    expect(own).toContain(3_700);
    expect(own).not.toContain(9_000);
  });

  it('только учредитель и гл. бухгалтер; фильтр точки не-цеха — ноль строк', async () => {
    expect(code(await runReport(pc.ctx, { reportId: 'production', filters: { period: DAY } }))).toBe('FORBIDDEN');
    expect(code(await runReport(w.ctx.rest1, { reportId: 'production', filters: { period: DAY } }))).toBe('FORBIDDEN');
    expect(data(await runReport(w.ctx.admin, { reportId: 'production', filters: { period: DAY, location: w.loc.rest1 } })).rows).toEqual([]);
  });
});
