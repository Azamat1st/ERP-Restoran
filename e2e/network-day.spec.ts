import { expect, type Locator, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { addProduct, cameraShot, downloadXlsx, localDate, msg, pressPin, signIn, visibleText } from './support/ui';

// Таск 11: «день сети» (история 1, §18 № 2) — весь путь через браузер на собранной версии: закупка → слепая приёмка на складе с
// недостачей → тревога → решение админа в карточке панели → заявка ресторана → отгрузка с грузчиком под PIN → слепая приёмка в
// ресторане → всё видно в журнале и в «Плюсах и минусах» → скачанные .xlsx содержат эти строки. Подготовка — только мир testkit.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

/** Выгрузка в Excel лежит в «⋯» над таблицей (кит D·Nur): открыть меню, нажать пункт. */
const exportFrom = (page: Page, table: Locator, label: string, menu = 'Ещё действия') => async () => {
  await table.getByRole('button', { name: menu }).click();
  await page.getByRole('dialog').getByRole('button', { name: label }).click();
};

/** Колонки сверх карточки (телефон) и сверх семи (компьютер) лежат под «Подробнее»: раскрыть все строки таблицы. */
const expandRows = async (table: Locator) => {
  const more = table.getByRole('button', { name: /^(Подробнее|Batafsil)$/ });
  // Подпись раскрытой строки меняется на «Свернуть» — следующая закрытая всегда первая.
  while ((await more.count()) > 0) await more.first().click();
};

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const COMMON = msg('ru', 'common');
const RCV = msg('ru', 'receiving').ui;
const MV = msg('ru', 'movement');
const ALERT = msg('ru', 'alerts');
const DASH = msg('ru', 'dashboard');
const REP = msg('ru', 'reports');
const CAPTURE = msg('ru', 'files').capture;
const RICE = 'Рис';
const LOADER = 'Грузчик 1';
const SUPPLIER = 'Продавец с рынка';
const BOUGHT_KG = 20;
const COUNTED_KG = 18;
const PRICE_RUB = 40;
const REQUESTED_KG = 10;

let password = '';
let loaderPin = '';
let today = '';
const day = { purchase: 0, request: 0, transfer: 0 };

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { getSettings } = await import('../src/domain/catalog/settings');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  loaderPin = w.workers.loader.pin;
  today = localDate((await getSettings()).timezone);
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('закупщик: закупка 20 кг риса на склад с фото чека → «Сохранено»', async ({ page }) => {
  await signIn(page, 'purchaser', password);
  await page.goto('/p');
  await page.getByRole('link', { name: '+ Закупка' }).click();
  await page.waitForURL((url) => url.pathname === '/p/purchase');
  await page.getByPlaceholder(COMMON.picker.searchSupplier).fill('Продавец');
  await page.getByRole('button', { name: SUPPLIER, exact: true }).click();
  await page.getByLabel('Куда').selectOption({ label: 'Склад' });
  await page.getByPlaceholder(COMMON.picker.searchProduct).fill(RICE);
  await page.getByRole('button', { name: RICE, exact: true }).click();
  await page.locator('input[name="qty-0"]').fill(String(BOUGHT_KG));
  await page.locator('input[name="price-0"]').fill(String(PRICE_RUB));
  await page.locator('input[name="receiptTotal"]').fill(String(BOUGHT_KG * PRICE_RUB));
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'chek.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await expect(page.getByText(CAPTURE.retake)).toBeVisible();
  await page.getByRole('button', { name: 'Дальше' }).click();
  await expect(page.getByTestId('review')).toContainText(`${RICE}: ${BOUGHT_KG} кг × ${PRICE_RUB}`);
  await page.getByRole('button', { name: 'Сохранить' }).click();
  const saved = page.getByRole('status').filter({ hasText: 'Сохранено: Закупка №' });
  await expect(saved).toContainText('В пути');
  day.purchase = Number((await saved.textContent())!.match(/№ (\d+)/)![1]);
});

test('склад: слепая приёмка без чисел закупки, насчитали 18 из 20 → «Расхождение»', async ({ page }) => {
  await signIn(page, 'warehouse', password);
  await page.goto('/l');
  const item = page.getByRole('link', { name: new RegExp(`№ ${day.purchase}\\b`) });
  await expect(item).not.toContainText(`${BOUGHT_KG} кг`);
  await item.click();
  await expect(page.getByText(RCV.sheet.hint)).toBeVisible();
  await expect(page.locator('main')).not.toContainText(String(BOUGHT_KG));
  await page.locator('input[name="qty-0"]').fill(String(COUNTED_KG));
  await page.getByRole('button', { name: RCV.sheet.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: RCV.result.discrepancy })).toBeVisible();
});

test('админ: тревога «Расхождение при приёмке» в «Ждут вашего решения» решена кнопкой в карточке', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a?preset=today');
  await expect(page.getByRole('heading', { name: DASH.pending.title })).toBeVisible();
  const card = page.getByRole('article', { name: ALERT.type.receipt_discrepancy });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(RICE);
  await card.getByRole('button', { name: ALERT.action.supplier_claim }).click();
  await expect(card).toHaveCount(0);
  await page.goto('/a/alerts?status=resolved');
  await expect(page.getByRole('article', { name: ALERT.type.receipt_discrepancy })).toContainText(ALERT.action.supplier_claim);
});

test('ресторан 1: заявка на 10 кг риса → «Отправлено» на склад', async ({ page }) => {
  await signIn(page, 'rest1', password);
  await page.goto('/l');
  await page.getByRole('link', { name: MV.home.op.request, exact: true }).click();
  await addProduct(page, RCV.sheet.addProduct, RICE);
  await page.locator('input[name="qty-0"]').fill(String(REQUESTED_KG));
  await page.getByRole('button', { name: MV.request.submit }).click();
  const sent = page.getByRole('status').filter({ hasText: 'отправлена' });
  await expect(sent).toContainText('Склад: позиций 1');
  day.request = Number((await sent.textContent())!.match(/№ (\d+)/)![1]);
});

test('склад: сборка заявки → «Кто везёт» → PIN грузчика → «Отгружено», накладная в пути', async ({ page }) => {
  await signIn(page, 'warehouse', password);
  await page.goto('/l');
  await page.getByRole('link', { name: new RegExp(`Заявка № ${day.request}\\b`) }).click();
  await expect(page.locator('input[name="picked-0"]')).toHaveValue(String(REQUESTED_KG));
  await expect(page.getByText(`По учёту: ${COUNTED_KG} кг`)).toBeVisible();
  await page.getByRole('button', { name: MV.pick.next }).click();
  await expect(page.getByRole('heading', { name: MV.carrier.title })).toBeVisible();
  await page.getByRole('button', { name: LOADER }).click();
  await pressPin(page, loaderPin, COMMON.pin.submit);
  const shipped = page.getByRole('status').filter({ hasText: MV.carrier.done });
  await expect(shipped).toContainText(/Накладная № \d+ в пути/);
  day.transfer = Number((await shipped.textContent())!.match(/№ (\d+)/)![1]);
});

test('ресторан 1: слепая приёмка отгрузки → «Сошлось»', async ({ page }) => {
  await signIn(page, 'rest1', password);
  await page.goto('/l');
  const item = page.getByRole('link', { name: new RegExp(`${COMMON.docKind.by_request} № ${day.transfer}\\b`) });
  await expect(item).not.toContainText(`${REQUESTED_KG} кг`);
  await item.click();
  await page.locator('input[name="qty-0"]').fill(String(REQUESTED_KG));
  await page.getByRole('button', { name: RCV.sheet.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: RCV.result.match })).toBeVisible();
});

test('админ: весь день в журнале и в выгрузке журнала .xlsx', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/journal');
  const table = page.getByTestId('table-journal');
  await expandRows(table);
  for (const who of ['Закупщик 1', 'Приёмщик склада', 'Менеджер ресторана 1', LOADER]) await expect(visibleText(table, who)).toBeVisible();
  const col = REP.col;
  const file = await downloadXlsx(page, exportFrom(page, table, REP.table.export), [col.docType, col.number, col.product]);
  const row = (type: string, number: number) => file.rows.filter((r) => r[col.docType] === COMMON.docType[type] && r[col.number] === String(number));
  expect(row('purchase', day.purchase)[0]).toMatchObject({ [col.product]: RICE, [col.author]: 'Закупщик 1' });
  expect(row('transfer', day.transfer)[0]).toMatchObject({ [col.product]: RICE, [col.carrier]: LOADER, [col.qty]: String(REQUESTED_KG) });
  const receipts = file.rows.filter((r) => r[col.docType] === COMMON.docType.receipt);
  expect(receipts.map((r) => [r[col.location], r[col.qty]]).sort()).toEqual([['Ресторан 1', String(REQUESTED_KG)], ['Склад', String(COUNTED_KG)]]);
});

test('админ: «Плюсы и минусы» — минус склада по сверке −2 кг на 80 (в валюте настроек) с решением; то же в .xlsx', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto(`/a/reports/pluses_minuses?period_from=${today}&period_to=${today}`);
  const table = page.getByTestId('table-pluses_minuses');
  await expandRows(table);
  await expect(visibleText(table, RICE)).toBeVisible();
  const col = REP.col;
  const file = await downloadXlsx(page, exportFrom(page, table, REP.table.export), [col.location, col.product, col.minus]);
  expect(file.name).toMatch(/^Плюсы и минусы_.+\.xlsx$/);
  // Ресторан принял ровно отгруженное — у него строк нет; у склада одна: недостача 2 кг × 40 ₽, решение — претензия поставщику.
  const minus = String((BOUGHT_KG - COUNTED_KG) * PRICE_RUB);
  const lines = file.rows.filter((r) => r[col.location] !== REP.table.totals);
  expect(lines.map((r) => r[col.location])).toEqual(['Склад']);
  expect(lines[0]).toMatchObject({ [col.product]: RICE, [col.diff]: String(COUNTED_KG - BOUGHT_KG), [col.minus]: minus, [col.resolvedBy]: 'Админ 1' });
  expect(lines[0][col.resolution]).not.toBe('');
  expect(file.rows.find((r) => r[col.location] === REP.table.totals)).toMatchObject({ [col.minus]: minus });
});
