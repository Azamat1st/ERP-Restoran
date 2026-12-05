import { expect, type Locator, type Page, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { resetE2eDb } from './support/db';

// §18 № 1 (конец сценария): админ загружает Excel с ошибкой → видит строку и колонку → исправляет → записывает;
// выгружает таблицу товаров в .xlsx; на узбекском — заголовки файла на узбекском.
/** Выгрузка в Excel лежит в «⋯» над таблицей (кит D·Nur): открыть меню, нажать пункт. */
const exportFrom = (page: Page, table: Locator, label: string, menu = 'Ещё действия') => async () => {
  await table.getByRole('button', { name: menu }).click();
  await page.getByRole('dialog').getByRole('button', { name: label }).click();
};

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  await resetE2eDb();
});

const ADMIN = { login: 'boss', password: 'boss-password-1' };
const PRODUCT = 'Товар-заготовка [демо]';
const REVIEW_B = 'Заготовка-проверить [демо]';
const PLAIN_C = 'Заготовка-обычная [демо]';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TEMPLATE_HEADER = ['Название*', 'Группа', 'Единица* (кг / л / шт)', 'Упаковка: название', 'Упаковка: сколько единиц',
  'Мясо (да / нет)', 'Штуки и вес (да / нет)', 'Откуда отпускается (название точки; пусто — закупщик)'];

async function setupAdmin(page: Page) {
  await page.goto('/setup');
  await page.getByLabel('ФИО').fill('Первый Админ');
  await page.getByLabel('Логин').fill(ADMIN.login);
  await page.getByLabel('Пароль').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Создать и войти' }).click();
  await expect(page).toHaveURL(/\/a\/directory\/users$/);
}

async function download(page: Page, trigger: () => Promise<void>) {
  const [file] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await file.path());
  return { workbook, name: file.suggestedFilename() };
}

/** «Проверить» ставит закупщик быстрым добавлением (таск 05); здесь — прямо в базе e2e. */
async function markNeedsReview(names: string[]) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL_E2E });
  await client.connect();
  try {
    await client.query('UPDATE products SET needs_review = true WHERE name = ANY($1)', [names]);
  } finally {
    await client.end();
  }
}

const headerOf = (workbook: ExcelJS.Workbook) => (workbook.worksheets[0].getRow(1).values as unknown[]).slice(1).map(String);

async function productsFile(header: string[], unit: string, more: string[] = []): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Товары');
  sheet.addRow(header);
  for (const name of [PRODUCT, ...more]) sheet.addRow([name, 'группа-заготовка', unit, '', '', 'нет', 'нет', '']);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test('импорт с ошибкой → исправление → запись → выгрузка товаров на русском и узбекском', async ({ page }) => {
  await setupAdmin(page);
  await expect(page.getByTestId('bell')).toHaveAttribute('href', '/notifications');

  await page.goto('/a/directory/products');
  await page.getByRole('link', { name: 'Загрузить из Excel' }).first().click();
  await expect(page).toHaveURL(/\/a\/directory\/products\/import$/);

  const template = await download(page, () => page.getByRole('link', { name: 'Скачать шаблон' }).click());
  expect(headerOf(template.workbook)).toEqual(TEMPLATE_HEADER);

  const fileInput = page.getByLabel('Файл .xlsx или .csv, до 5 МБ и 5 000 строк');
  await fileInput.setInputFiles({ name: 'tovary.xlsx', mimeType: XLSX, buffer: await productsFile(TEMPLATE_HEADER, 'ящик') });
  await page.getByRole('button', { name: 'Проверить файл' }).click();
  const errorRow = page.getByTestId('import-errors').getByRole('row').nth(1);
  await expect(errorRow.getByRole('cell').nth(0)).toHaveText('2');
  await expect(errorRow.getByRole('cell').nth(1)).toHaveText('Единица* (кг / л / шт)');
  await expect(errorRow.getByRole('cell').nth(2)).toHaveText('Неизвестная единица — нужно кг, л или шт');
  await expect(page.getByRole('button', { name: 'Записать' })).toHaveCount(0);

  await fileInput.setInputFiles({ name: 'tovary.xlsx', mimeType: XLSX, buffer: await productsFile(TEMPLATE_HEADER, 'кг', [REVIEW_B, PLAIN_C]) });
  await page.getByRole('button', { name: 'Проверить файл' }).click();
  await expect(page.getByText('Будет создано: 3 · обновлено: 0')).toBeVisible();
  await page.getByRole('button', { name: 'Записать' }).click();
  await expect(page.getByText('Записано: создано 3, обновлено 0')).toBeVisible();

  await page.getByRole('link', { name: 'К товарам' }).click();
  await expect(page).toHaveURL(/\/a\/directory\/products$/);
  await markNeedsReview([PRODUCT, REVIEW_B]);
  await page.reload();
  const table = page.getByTestId('table-products');
  const filters = page.getByRole('dialog');
  const reviewChip = table.getByRole('button', { name: 'Убрать фильтр: Только «Проверить»' });
  await table.getByRole('button', { name: /^Фильтры/ }).click();
  await filters.getByLabel('Только «Проверить»').check();
  await filters.getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL(/review=1/);
  await expect(table).toContainText(REVIEW_B);
  await expect(table).not.toContainText(PLAIN_C);

  // Правка открывается из строки таблицы — та же форма таска 02; ссылка несёт фильтр.
  await table.getByRole('link', { name: PRODUCT, exact: true }).click();
  await expect(page).toHaveURL(/review=1/);
  await expect(page).toHaveURL(/edit=/);
  const panel = page.locator('#edit');
  await panel.getByLabel('Группа', { exact: true }).fill('группа-правка');
  await panel.getByRole('button', { name: 'Сохранить' }).click();
  // После «Сохранить»: «Проверить» включено, список тот же; сохранённый админом товар проверен и из него выходит (§6).
  await expect(table).not.toContainText(PRODUCT);
  await expect(reviewChip).toBeVisible();
  await expect(table).toContainText(REVIEW_B);
  await expect(table).not.toContainText(PLAIN_C);

  await table.getByRole('button', { name: /^Фильтры/ }).click();
  await filters.getByRole('button', { name: 'Сбросить' }).click();
  await expect(table).toContainText('группа-правка');

  const ru = await download(page, exportFrom(page, table, 'Выгрузить в Excel'));
  expect(ru.name).toMatch(/^Товары_.+\.xlsx$/);
  expect(headerOf(ru.workbook)[0]).toBe('Название');
  expect(ru.workbook.worksheets[0].getColumn(1).values).toEqual(expect.arrayContaining([PRODUCT, REVIEW_B, PLAIN_C]));

  await page.goto('/a/reports');
  await page.getByRole('link', { name: 'Товары', exact: true }).click();
  await expect(page).toHaveURL(/\/a\/reports\/products$/);
  await expect(page.getByTestId('table-products')).toContainText(PRODUCT);

  await page.goto('/profile');
  await page.getByRole('button', { name: 'Oʻzbekcha' }).click();
  await expect(page.getByRole('heading', { name: 'Profil' })).toBeVisible();
  await page.goto('/a/directory/products');
  const uz = await download(page, exportFrom(page, page.getByTestId('table-products'), 'Excelga yuklab olish', 'Boshqa amallar'));
  expect(uz.name).toMatch(/^Mahsulotlar_.+\.xlsx$/);
  expect(headerOf(uz.workbook)[0]).toBe('Nomi');
});
