import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { addProduct, cameraShot, msg, must, pressPin, signIn, trackScreens, tapTile, tapAction, awaitingRow } from './support/ui';

// Таск 11, §18 № 10 (история 94, §13): менеджер на адресах админа видит «Нет доступа»; каждая операция карты §13 — не больше
// 3 экранов после главной роли (экраны считает trackScreens: шаг карты по своему признаку + каждый уход браузера с главной).
// Уже покрыто и здесь не повторяется: «Закупка» из 5 позиций — ≤ 30 действий и ≤ 3 экранов (purchasing.spec, история 39);
// «Решение тревоги» — 0 экранов, кнопка в карточке панели (dashboard.spec).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const MAX_SCREENS = 3;
const DAY = 86_400_000;
const COMMON = msg('ru', 'common');
const RCV = msg('ru', 'receiving').ui;
const MV = msg('ru', 'movement');
const CAPTURE = msg('ru', 'files').capture;
const NO_ACCESS = COMMON.noAccess.title as string;
const ADMIN_PATHS = ['/a', '/a/indicators', '/a/map', '/a/compare', '/a/alerts', '/a/journal', '/a/reports', '/a/reports/journal', '/a/suggestions', '/a/act-as', '/a/directory/users',
  '/a/settings'];

let password = '';
let loaderPin = '';
let cexPin = '';
const seed = { purchase: 0, order: 0 };
let requestNumber = 0;

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { withTx } = await import('../src/domain/platform');
  const { createDocument, postMovements } = await import('../src/domain/ledger');
  const { submitPurchase } = await import('../src/domain/purchasing');
  // Виды тревог здесь не регистрируются: подготовка ничего не поднимает (цен до неё нет, итог чека сходится), а вид с пустыми
  // кнопками, зарегистрированный в общем воркере, ломает спеки, которые жмут кнопки тревог в своём процессе (purchasing, journal-alerts).
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  loaderPin = w.workers.loader.pin;
  cexPin = w.workers.cexWorkers[0].pin;
  // Остатки (подготовка): 50 кг риса на складе и 20 кг баранины в цехе — выпуском от админа за точку.
  const stock = async (locationId: string, productId: string, qty: number) => withTx(async (tx) => {
    const doc = await createDocument(tx, { ...w.ctx.admin, actingLocationId: locationId }, { type: 'output', kind: null, status: 'posted', locationId,
      lines: [{ productId, qty }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
  await stock(w.loc.warehouse, w.products.rice, 50);
  await stock(w.loc.cex, w.products.lambMeat, 20);
  // Входящие на склад: «купил сам» 10 кг риса и заказ поставщику 20 л молока по 10 ₽.
  const bought = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: 10 * 4000, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, lines: [{ productId: w.products.rice, qty: 10, unit: null, pricePerUnit: 4000, priceConfirmed: true }],
    photos: [{ fileId: await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' }), role: 'receipt' }], clientCreatedAt: new Date().toISOString() }));
  const order = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'supplier_order', supplierId: w.suppliers.dairy,
    toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null,
    deliveryDate: new Date(Date.now() + DAY).toISOString().slice(0, 10), deliveryNote: null,
    lines: [{ productId: w.products.milk, qty: 20, pricePerUnit: 1000 }], photos: [], clientCreatedAt: new Date().toISOString() }));
  // Уведомления «новый входящий документ» занимают место в «Сегодня» (там три карточки): склад прочитал их — приёмки видны с главной.
  const { markNotificationsRead } = await import('../src/domain/alerts');
  must(await markNotificationsRead(w.ctx.warehouse, { ids: 'all' }));
  seed.purchase = bought.number;
  seed.order = order.number;
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

/** Вошёл, стоит на главной роли — отсюда считаются экраны. */
async function atHome(page: Page, login: string, home: string) {
  await signIn(page, login, password);
  await page.goto(home);
  return trackScreens(page);
}

function expectWithinLimit(result: { steps: string[]; pages: string[] }) {
  expect(result.steps.length, `экраны: ${result.steps.join(' → ')}`).toBeLessThanOrEqual(MAX_SCREENS);
  expect(result.pages.length, `адреса после главной: ${result.pages.join(', ')}`).toBeLessThanOrEqual(result.steps.length);
}

test('менеджер открывает адреса админа → «Нет доступа»; выгрузка отчёта админа — 403', async ({ page }) => {
  await signIn(page, 'rest1', password);
  for (const path of ADMIN_PATHS) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: NO_ACCESS }), path).toBeVisible();
  }
  expect((await page.request.get('/api/reports/journal/export')).status()).toBe(403);
});

// Таск 22, U-44: настройки с двумя строками вкладок (разделы и группы порогов) не шире экрана 360 px.
test('настройки на 360 px: две строки вкладок не шире экрана', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page, 'admin', password);
  await page.goto('/a/settings');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'страница шире экрана').toBeLessThanOrEqual(360);
  await expect(page.locator('a[href="/a/settings?group=cash"]').first(), 'строка групп порогов').toBeVisible();
});

// Приёмки идут раньше формы заказа поставщику: та создаёт ещё одно входящее на склад и вытесняет приёмки из трёх карточек «Сегодня».
test('приёмка закупки: слепой лист → результат', async ({ page }) => {
  const screens = await atHome(page, 'warehouse', '/l');
  await awaitingRow(page, seed.purchase).click();
  await screens.step('слепой лист', page.getByText(RCV.sheet.hint));
  await page.locator('input[name="qty-0"]').fill('10');
  await page.getByRole('button', { name: RCV.sheet.confirm }).click();
  await screens.step('результат', page.getByRole('status').filter({ hasText: RCV.result.match }));
  expectWithinLimit(screens.finish());
});

test('приёмка заказа поставщику: слепой лист → накладная → результат', async ({ page }) => {
  const screens = await atHome(page, 'warehouse', '/l');
  await awaitingRow(page, seed.order).click();
  await screens.step('слепой лист', page.getByText(RCV.sheet.hint));
  await page.locator('input[name="qty-0"]').fill('20');
  await page.getByRole('button', { name: RCV.sheet.confirm }).click();
  await screens.step('накладная', page.getByRole('heading', { name: RCV.invoice.title }));
  await page.locator('input[name="invoiceNumber"]').fill('N-10');
  const uploaded = page.waitForResponse((r) => r.url().includes('/api/photos') && r.status() === 200);
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'nakladnaya.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await uploaded;
  await expect(page.getByText(CAPTURE.retake)).toBeVisible();
  await page.locator('input[name="invoice-qty-0"]').fill('20');
  await page.locator('input[name="invoice-price-0"]').fill('10');
  await page.locator('input[name="invoiceTotal"]').fill('200');
  await page.getByRole('button', { name: RCV.invoice.submit }).click();
  await screens.step('результат', page.getByRole('status').filter({ hasText: RCV.result.match }));
  expectWithinLimit(screens.finish());
});

test('заказ поставщику: форма → проверка → «Отправить поставщику»', async ({ page }) => {
  const screens = await atHome(page, 'purchaser', '/p');
  await page.getByTestId('section-pur_order').click();
  await screens.step('форма', page.getByLabel('Куда'));
  await page.getByPlaceholder(COMMON.picker.searchSupplier).fill('Молочная');
  await page.getByRole('button', { name: 'Молочная ферма', exact: true }).click();
  await page.getByLabel('Куда').selectOption({ label: 'Склад' });
  await page.getByLabel('Обещано поставщиком').fill(new Date(Date.now() + DAY).toISOString().slice(0, 10));
  await page.getByPlaceholder(COMMON.picker.searchProduct).fill('Молоко');
  await page.getByRole('button', { name: 'Молоко', exact: true }).click();
  await page.locator('input[name="qty-0"]').fill('5');
  await page.locator('input[name="price-0"]').fill('10');
  await page.getByRole('button', { name: 'Дальше' }).click();
  await screens.step('проверка', page.getByTestId('review'));
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await screens.step('«Отправить поставщику»', page.getByTestId('share-text'));
  expectWithinLimit(screens.finish());
});

test('заявка ресторана: форма → «Отправлено»', async ({ page }) => {
  const screens = await atHome(page, 'rest1', '/l');
  await tapAction(page);
  await screens.step('форма', page.getByRole('heading', { name: MV.request.newTitle }));
  await addProduct(page, RCV.sheet.addProduct, 'Рис');
  await page.locator('input[name="qty-0"]').fill('10');
  await page.getByRole('button', { name: MV.request.submit }).click();
  const sent = page.getByRole('status').filter({ hasText: 'отправлена' });
  await screens.step('«Отправлено»', sent);
  requestNumber = Number((await sent.textContent())!.match(/№ (\d+)/)![1]);
  expectWithinLimit(screens.finish());
});

test('сборка и отгрузка: лист сборки → «Кто везёт» + PIN → «Отгружено»', async ({ page }) => {
  const screens = await atHome(page, 'warehouse', '/l');
  await page.getByRole('link', { name: new RegExp(`заявку № ${requestNumber}\\b`) }).click();
  await screens.step('лист сборки', page.locator('input[name="picked-0"]'));
  await page.getByRole('button', { name: MV.pick.next }).click();
  await screens.step('«Кто везёт» + PIN', page.getByRole('heading', { name: MV.carrier.title }));
  await page.getByRole('button', { name: 'Грузчик 1' }).click();
  await pressPin(page, loaderPin, COMMON.pin.submit);
  await screens.step('«Отгружено»', page.getByRole('status').filter({ hasText: MV.carrier.done }));
  expectWithinLimit(screens.finish());
});

test('выдача работнику: строки → экран работника с PIN → «Выдано»', async ({ page }) => {
  const screens = await atHome(page, 'cex', '/l');
  // Разделка готова: у мясного цеха выдача — первый пункт листа «Производство» (Общее решение 13).
  await tapTile(page, 'produce', MV.issue.title);
  await screens.step('строки', page.getByRole('button', { name: 'Работник цеха 1', exact: true }));
  await page.getByRole('button', { name: 'Работник цеха 1', exact: true }).click();
  await addProduct(page, RCV.sheet.addProduct, 'Баранина');
  await page.locator('input[name="qty-0"]').fill('5');
  await page.getByRole('button', { name: MV.issue.hand, exact: true }).click();
  await screens.step('экран работника с PIN', page.getByText(COMMON.pin.youReceive.replace('{summary}', 'Баранина 5 кг')));
  await pressPin(page, cexPin, COMMON.pin.submit);
  await screens.step('«Выдано»', page.getByRole('status').filter({ hasText: MV.issue.done }));
  expectWithinLimit(screens.finish());
});

test('выпуск: форма → «Записано»', async ({ page }) => {
  const screens = await atHome(page, 'cex', '/l');
  // Строка действия мясного цеха — «Разделка»; выпуск — пункт листа «Производство».
  await tapTile(page, 'produce', MV.output.title);
  await screens.step('форма', page.getByRole('button', { name: MV.output.submit, exact: true }));
  await addProduct(page, RCV.sheet.addProduct, 'Баранина');
  await page.locator('input[name="qty-0"]').fill('3');
  await page.locator('select[name="worker-0"]').selectOption({ label: 'Работник цеха 1' });
  await page.getByRole('button', { name: MV.output.submit, exact: true }).click();
  await screens.step('«Записано»', page.getByRole('status').filter({ hasText: MV.output.done }));
  expectWithinLimit(screens.finish());
});
