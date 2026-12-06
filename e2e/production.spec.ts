import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, must, signIn, tapAction } from './support/ui';

// Таск 03 (часть A1, R05–R07): мясной цех разделывает партию туши на телефоне — живая сводка отхода, «Разделка записана»,
// карточка с отходом и отклонением, остатки цеха; «Отменить запись» возвращает остатки и закрывает тревогу «отход выше нормы».
// Таск 06 (R09–R11): учредитель заводит рецепт; приёмщик производственного цеха выпускает партию по норме с правкой факта →
// карточка, остаток цеха, себестоимость у учредителя → «Отменить запись».
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });
test.skip(({ isMobile }) => !isMobile, 'телефонное окно приёмщика цеха');

const PR = msg('ru', 'production').cutting;
const RUN = msg('ru', 'production').run;
const RECIPES = msg('ru', 'production').recipes;
const ADD_PRODUCT = msg('ru', 'receiving').ui.sheet.addProduct;
const DV = msg('ru', 'docview');
const COMMON = msg('ru', 'common');
type World = Awaited<ReturnType<(typeof import('../src/testkit'))['makeWorld']>>;
type Parts = Awaited<ReturnType<(typeof import('../src/testkit/productionWorld'))['setMeatParts']>>;
type ProductionCex = Awaited<ReturnType<(typeof import('../src/testkit/productionWorld'))['addProductionCex']>>;
let w: World;
let parts: Parts;
let pc: ProductionCex;
let pastry = '';
let password = '';
let documentId = '';
let runId = '';
/** Туша: 40 кг (две по 20) по 70 000 за кг — партия сырья мясного цеха. */
const CARCASS_PRICE = 70_000;
/** Сырьё производственного цеха: рис 20 кг по 10 000, молоко 10 л по 12 000. */
const RICE_PRICE = 10_000;
const MILK_PRICE = 12_000;
const PASTRY = '[тест] Выпечка 1';

test.beforeAll(async ({}, testInfo) => {
  if (testInfo.project.name !== 'phone') return; // тесты файла только на телефоне — базу на компьютере не готовим
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { addProductionCex, setMeatParts } = await import('../src/testkit/productionWorld');
  const { createProduct } = await import('../src/domain/catalog');
  const { submitPurchase } = await import('../src/domain/purchasing');
  const { confirmReceipt, getBlindSheet } = await import('../src/domain/receiving');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  w = await makeWorld();
  parts = await setMeatParts(w); // «Баранина» 70 % и «Кости бараньи» 10 % из «Туши барана» → норма отхода 20 %
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const now = new Date().toISOString();
  const purchase = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard,
    toLocationId: w.loc.cex, invoiceNumber: null, noReceipt: false, receiptTotal: 40 * CARCASS_PRICE, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, lines: [{ productId: w.products.lambCarcass, qty: 40, pieces: 2, unit: null, pricePerUnit: CARCASS_PRICE, priceConfirmed: true }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: now })).documentId;
  const sheet = must(await getBlindSheet(w.ctx.cex, { documentId: purchase }));
  must(await confirmReceipt(w.ctx.cex, { idempotencyKey: randomUUID(), documentId: purchase, photoIds: [], clientCreatedAt: now,
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: null, pieceWeights: [20, 20] })) }));

  // Производственный цех (логин pcex): что выпускаем и сырьё на остатке — закупка и приёмка приёмщиком цеха.
  pc = await addProductionCex(w);
  pastry = must(await createProduct(w.ctx.admin, { idempotencyKey: randomUUID(), name: PASTRY, group: null, baseUnit: 'pcs', packUnits: [],
    isMeat: false, hasPieces: false, supplyLocationId: pc.loc })).id;
  const rawPhoto = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const rawPurchase = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard,
    toLocationId: pc.loc, invoiceNumber: null, noReceipt: false, receiptTotal: 20 * RICE_PRICE + 10 * MILK_PRICE, totalMismatchReason: null,
    deliveryDate: null, deliveryNote: null, lines: [
      { productId: w.products.rice, qty: 20, pieces: null, unit: null, pricePerUnit: RICE_PRICE, priceConfirmed: true },
      { productId: w.products.milk, qty: 10, pieces: null, unit: null, pricePerUnit: MILK_PRICE, priceConfirmed: true }],
    photos: [{ fileId: rawPhoto, role: 'receipt' }], clientCreatedAt: now })).documentId;
  const rawSheet = must(await getBlindSheet(pc.ctx, { documentId: rawPurchase }));
  must(await confirmReceipt(pc.ctx, { idempotencyKey: randomUUID(), documentId: rawPurchase, photoIds: [], clientCreatedAt: now,
    lines: rawSheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: l.productId === w.products.rice ? 20 : 10, pieceWeights: null })) }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const qtyAt = async (locationId: string, productId: string) => {
  const { withTx } = await import('../src/domain/platform');
  const { getBalance } = await import('../src/domain/ledger');
  return withTx(async (tx) => (await getBalance(tx, { locationId, productId })).qty);
};
const qtyAtCex = (productId: string) => qtyAt(w.loc.cex, productId);
const alertStatus = async (docId: string) => {
  const { getDb } = await import('../src/db/client');
  const { alerts } = await import('../src/db/schema');
  const { eq } = await import('drizzle-orm');
  const [row] = await getDb().select({ status: alerts.status }).from(alerts).where(eq(alerts.dedupeKey, `cutting_over_waste:${docId}`));
  return row?.status ?? null;
};

test('разделка партии: живая сводка → «Разделка записана» → карточка с отходом → остатки цеха', async ({ page }) => {
  await signIn(page, 'cex', password);
  await page.goto('/l');
  await tapAction(page); // строка действия мясного цеха — «Разделка»
  await expect(page.getByRole('heading', { name: PR.title, exact: true })).toBeVisible();

  // Шаг 1: партия — приход туши, 40 кг; цены у приёмщика нет.
  const batch = page.getByTestId('cutting-batch').filter({ hasText: 'Туша барана' });
  await expect(batch).toContainText('40 кг');
  await expect(batch).not.toContainText('за кг');
  await batch.click();

  // Шаг 2: взяли 10 кг, части подставлены из справочника; 6 + 1 = 7 кг → отход 3 кг (30 %), норма 20 %, отклонение +10 п. п.
  await expect(page.locator('input[name="rawQty"]')).toHaveValue('40');
  await page.locator('input[name="rawQty"]').fill('10');
  await expect(page.getByText('Баранина', { exact: true })).toBeVisible();
  await expect(page.getByText('Кости бараньи', { exact: true })).toBeVisible();
  await page.locator('input[name="qty-0"]').fill('6');
  await page.locator('input[name="qty-1"]').fill('1');
  const totals = page.getByTestId('cutting-totals');
  await expect(totals).toContainText('7 кг');
  await expect(totals).toContainText('3 кг (30 %)');
  await expect(totals).toContainText('20 %');
  await expect(totals).toContainText('+10 п. п.');
  await page.getByRole('button', { name: PR.submit, exact: true }).click();

  const done = page.getByRole('status').filter({ hasText: PR.done });
  await expect(done).toBeVisible();
  await done.getByRole('link', { name: /№ \d+/ }).click();
  await page.waitForURL(/\/doc\//);
  documentId = new URL(page.url()).pathname.split('/').pop() ?? '';
  const card = page.getByTestId('cutting-summary');
  await expect(card).toContainText('3 кг (30 %)');
  await expect(card).toContainText('+10 п. п.');
  await expect(card).not.toContainText(PR.card.unitCost);

  // Остатки цеха: сырьё −10, части +6 и +1; тревога «отход выше нормы» открыта.
  await page.goto('/l/stock');
  await expect(page.getByRole('listitem').filter({ hasText: 'Кости бараньи' })).toContainText('1 кг');
  expect(await qtyAtCex(w.products.lambCarcass)).toBe(30);
  expect(await qtyAtCex(parts.meat)).toBe(6);
  expect(await alertStatus(documentId)).toBe('open');
});

test('учредитель видит на карточке себестоимость частей и стоимость отхода', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto(`/doc/${documentId}`);
  const card = page.getByTestId('cutting-summary');
  await expect(card).toContainText(PR.card.unitCost);
  await expect(card).toContainText(PR.card.wasteValue);
});

test('«Отменить запись» разделки: остатки вернулись, тревога закрылась сама', async ({ page }) => {
  await signIn(page, 'cex', password);
  await page.goto(`/doc/${documentId}`);
  await page.getByRole('button', { name: DV.cancel.record, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: DV.cancel.record, exact: true }).click();
  await expect(page.getByText(COMMON.docStatus.cancelled, { exact: true })).toBeVisible();
  expect(await qtyAtCex(w.products.lambCarcass)).toBe(40);
  expect(await qtyAtCex(parts.bones)).toBe(0);
  await expect.poll(() => alertStatus(documentId)).toBe('auto_closed');
});

/** «+ Товар» → поиск → выбор: строка сырья рецепта или выпуска. */
async function addRaw(page: import('@playwright/test').Page, name: string) {
  await page.getByRole('button', { name: ADD_PRODUCT, exact: true }).click();
  await page.getByPlaceholder(/товар/i).fill(name);
  await page.getByRole('button', { name, exact: true }).click();
}

test('учредитель заводит рецепт: на 100 шт — рис 2 кг и молоко 5 л', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/directory/recipes');
  await page.getByRole('button', { name: RECIPES.new, exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.locator('select[name="productId"]').selectOption({ label: `${PASTRY}, ${COMMON.unit.pcs}` });
  await sheet.locator('input[name="outputQty"]').fill('100');
  await addRaw(page, 'Рис');
  await sheet.locator('input[name="qty-0"]').fill('2');
  await addRaw(page, 'Молоко');
  await sheet.locator('input[name="qty-1"]').fill('5');
  await sheet.getByRole('button', { name: RECIPES.save, exact: true }).click();
  await expect(sheet).toBeHidden();
  const list = page.getByTestId('recipes-admin-list');
  await expect(list).toContainText(PASTRY);
  await expect(list).toContainText('Выход: 100 шт');
  await expect(list).toContainText('Строк сырья: 2');
});

test('выпуск по рецепту: норма на сделанное, правка факта → «Выпуск записан» → карточка и остаток цеха', async ({ page }) => {
  await signIn(page, 'pcex', password);
  await page.goto('/l/production');
  await expect(page.getByRole('heading', { name: RUN.title, exact: true })).toBeVisible();
  await page.getByTestId('production-recipes').getByRole('button').filter({ hasText: PASTRY }).click();

  // Сделали 50 из 100 по рецепту → норма: рис 1 кг, молоко 2,5 л; риса взяли больше — 1,2 кг. Денег у приёмщика нет.
  await page.locator('input[name="outputQty"]').fill('50');
  await expect(page.locator('input[name="qty-0"]')).toHaveValue('1');
  await expect(page.locator('input[name="qty-1"]')).toHaveValue('2.5');
  await page.locator('input[name="qty-0"]').fill('1.2');
  await page.locator('select[name="workerId"]').selectOption({ label: 'Сотрудник производственного цеха' });
  await expect(page.getByTestId('production-cost')).toHaveCount(0);
  await page.getByRole('button', { name: RUN.submit, exact: true }).click();

  const done = page.getByRole('status').filter({ hasText: RUN.done });
  await expect(done).toBeVisible();
  await done.getByRole('link', { name: /№ \d+/ }).click();
  await page.waitForURL(/\/doc\//);
  runId = new URL(page.url()).pathname.split('/').pop() ?? '';
  const card = page.getByTestId('production-summary');
  await expect(card).toContainText(`${PASTRY} — Выпущено: 50 шт`);
  await expect(card).toContainText('Кто делал: Сотрудник производственного цеха');
  await expect(card).toContainText('взяли 1,2 кг, норма 1 кг');
  await expect(card).toContainText('взяли 2,5 л, норма 2,5 л');
  await expect(card).not.toContainText(RUN.card.unitCost);

  // Остаток цеха: выпуск +50, сырьё − по факту.
  await page.goto('/l/stock');
  await expect(page.getByRole('listitem').filter({ hasText: PASTRY })).toContainText('50 шт');
  expect([await qtyAt(pc.loc, pastry), await qtyAt(pc.loc, w.products.rice), await qtyAt(pc.loc, w.products.milk)]).toEqual([50, 18.8, 7.5]);
});

test('учредитель видит на карточке выпуска себестоимость: (1,2 × 100 + 2,5 × 120) / 50 = 8,40 за штуку', async ({ page }) => {
  const { getSettings } = await import('../src/domain/catalog');
  const { formatMoney } = await import('../src/i18n/format');
  const { currencySymbol } = await getSettings();
  await signIn(page, 'admin', password);
  await page.goto(`/doc/${runId}`);
  const card = page.getByTestId('production-summary');
  await expect(card).toContainText(`${RUN.card.unitCost}: ${formatMoney(840, { locale: 'ru', symbol: currencySymbol })}`);
  await expect(card).toContainText(`${RUN.card.totalCost}: ${formatMoney(42_000, { locale: 'ru', symbol: currencySymbol })}`);
});

test('«Отменить запись» выпуска: выпуск ушёл, сырьё вернулось', async ({ page }) => {
  await signIn(page, 'pcex', password);
  await page.goto(`/doc/${runId}`);
  await page.getByRole('button', { name: DV.cancel.record, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: DV.cancel.record, exact: true }).click();
  await expect(page.getByText(COMMON.docStatus.cancelled, { exact: true })).toBeVisible();
  expect([await qtyAt(pc.loc, pastry), await qtyAt(pc.loc, w.products.rice), await qtyAt(pc.loc, w.products.milk)]).toEqual([0, 20, 10]);
});

test('выпуск: рис мешком — «мешок 25 кг» × 1 ложится в документ как 25 кг', async ({ page }) => {
  await signIn(page, 'pcex', password);
  await page.goto('/l/production');
  await page.getByTestId('production-recipes').getByRole('button').filter({ hasText: PASTRY }).click();
  // Выход по рецепту 100 шт → норма риса 2 кг; выбираем упаковку и вводим 1.
  const riceLine = page.getByRole('listitem').filter({ has: page.locator('input[name="qty-0"]') });
  await riceLine.getByRole('button', { name: `мешок 25 ${COMMON.unit.kg}`, exact: true }).click();
  await page.locator('input[name="qty-0"]').fill('1');
  await page.getByRole('button', { name: RUN.submit, exact: true }).click();
  // По учёту риса 20 кг, берут 25 — перерасход подтверждается галочкой.
  await page.getByRole('alert').getByRole('checkbox').check();
  await page.getByRole('button', { name: RUN.submit, exact: true }).click();

  const done = page.getByRole('status').filter({ hasText: RUN.done });
  await expect(done).toBeVisible();
  await done.getByRole('link', { name: /№ \d+/ }).click();
  await page.waitForURL(/\/doc\//);
  await expect(page.getByTestId('production-summary')).toContainText('взяли 25 кг, норма 2 кг');
  expect(await qtyAt(pc.loc, w.products.rice)).toBe(-5);
});
