import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, must, signIn, tapAction } from './support/ui';

// Таск 03 (часть A1, R05–R07): мясной цех разделывает партию туши на телефоне — живая сводка отхода, «Разделка записана»,
// карточка с отходом и отклонением, остатки цеха; «Отменить запись» возвращает остатки и закрывает тревогу «отход выше нормы».
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });
test.skip(({ isMobile }) => !isMobile, 'телефонное окно приёмщика цеха');

const PR = msg('ru', 'production').cutting;
const DV = msg('ru', 'docview');
const COMMON = msg('ru', 'common');
type World = Awaited<ReturnType<(typeof import('../src/testkit'))['makeWorld']>>;
type Parts = Awaited<ReturnType<(typeof import('../src/testkit/productionWorld'))['setMeatParts']>>;
let w: World;
let parts: Parts;
let password = '';
let documentId = '';
/** Туша: 40 кг (две по 20) по 70 000 за кг — партия сырья мясного цеха. */
const CARCASS_PRICE = 70_000;

test.beforeAll(async ({}, testInfo) => {
  if (testInfo.project.name !== 'phone') return; // тесты файла только на телефоне — базу на компьютере не готовим
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { setMeatParts } = await import('../src/testkit/productionWorld');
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
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const qtyAtCex = async (productId: string) => {
  const { withTx } = await import('../src/domain/platform');
  const { getBalance } = await import('../src/domain/ledger');
  return withTx(async (tx) => (await getBalance(tx, { locationId: w.loc.cex, productId })).qty);
};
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
