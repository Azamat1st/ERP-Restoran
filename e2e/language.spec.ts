import { randomUUID } from 'node:crypto';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { downloadXlsx, expandRows, exportFrom, msg, must, openHelp, signIn, visibleText } from './support/ui';

// Таск 11, §18 № 7 (история 96): переключение на узбекский в профиле → интерфейс и выгрузка Excel на узбекском, названия товаров,
// точек и людей — как заведены. Совпадение ключей ru/uz проверяет юнит-тест src/i18n/messages.test.ts.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const RU_ID = msg('ru', 'identity');
const UZ = { common: msg('uz', 'common'), reports: msg('uz', 'reports'), receiving: msg('uz', 'receiving'), movement: msg('uz', 'movement'), feedback: msg('uz', 'feedback'), kit: msg('uz', 'kit'), nav: msg('uz', 'nav') };
const RU_REPORTS = msg('ru', 'reports');
let password = '';
let purchaseNumber = 0;

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { submitPurchase } = await import('../src/domain/purchasing');
  // Виды тревог здесь не регистрируются: подготовка ничего не поднимает (цен до неё нет, итог чека сходится), а вид с пустыми
  // кнопками, зарегистрированный в общем воркере, ломает спеки, которые жмут кнопки тревог в своём процессе (purchasing, journal-alerts).
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  // Закупка риса на склад — она в журнале и в «Ждут приёмки» склада.
  const bought = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: 10 * 4000, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, lines: [{ productId: w.products.rice, qty: 10, unit: null, pricePerUnit: 4000, priceConfirmed: true }],
    photos: [{ fileId: await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' }), role: 'receipt' }], clientCreatedAt: new Date().toISOString() }));
  purchaseNumber = bought.number;
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('админ переключает язык на узбекский: меню и журнал на узбекском, «Рис» и «Склад» прежние; выгрузка на узбекском', async ({ page }, info) => {
  await signIn(page, 'admin', password);
  await page.goto('/profile');
  const uzButton = page.getByRole('button', { name: RU_ID.localeName.uz });
  await uzButton.click();
  await expect(uzButton).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/a/journal');
  await expect(page.getByRole('heading', { name: UZ.reports.title.journal })).toBeVisible();
  // Меню на узбекском: на компьютере пункт «Контроль операций» в панели, на телефоне — «Разделы» в нижнем меню.
  const menuLink = info.project.name === 'phone' ? UZ.nav.sections : UZ.nav.control;
  await expect(page.getByRole('link', { name: menuLink }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(RU_REPORTS.title.journal)).toHaveCount(0);
  const table = page.getByTestId('table-journal');
  await expandRows(table);
  await expect(visibleText(table, 'Рис')).toBeVisible();
  await expect(visibleText(table, 'Склад')).toBeVisible();

  const col = UZ.reports.col;
  const file = await downloadXlsx(page, exportFrom(page, table, UZ.reports.table.export, UZ.kit.overflow.label), [col.docType, col.product, col.location]);
  expect(file.name).toMatch(new RegExp(`^${UZ.reports.title.journal}_.+\\.xlsx$`));
  expect(file.header).not.toContain(RU_REPORTS.col.product);
  const row = file.rows.find((r) => r[col.number] === String(purchaseNumber));
  expect(row).toMatchObject({ [col.docType]: UZ.common.docType.purchase, [col.product]: 'Рис', [col.location]: 'Склад', [col.author]: 'Закупщик 1' });
});

test('приёмщик склада на узбекском: главная, кнопка «Adminga jo\'natish», слепой лист; «Рис» прежний', async ({ page }) => {
  await signIn(page, 'warehouse', password);
  await page.goto('/profile');
  const uzButton = page.getByRole('button', { name: RU_ID.localeName.uz });
  await uzButton.click();
  await expect(uzButton).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/l');
  await expect(page.getByTestId('home-card')).toContainText(UZ.movement.home.cardPick);
  await expect((await openHelp(page)).getByRole('button', { name: UZ.feedback.button })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/tasks?source=receiving.await');
  await page.getByRole('link', { name: new RegExp(`№ ${purchaseNumber}\\b`) }).click();
  await expect(page.getByText(UZ.receiving.ui.sheet.hint)).toBeVisible();
  await expect(visibleText(page, 'Рис')).toBeVisible();
});
