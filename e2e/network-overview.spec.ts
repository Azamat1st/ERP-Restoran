import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, signIn } from './support/ui';

// Таск 09: «Обзор сети» (U-18), «Все показатели» (С3), «Карта проектов» (U-19), «Руководителям» по группам (U-20),
// «Сравнение ресторанов», вкладки разделов сети, поиск в переключателе мест (U-12).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const OV = msg('ru', 'overview');
const NAV = msg('ru', 'nav');
const WARSAW = 'Варшавское Шоссе';
let password = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { createLocation } = await import('../src/domain/catalog');
  const { randomUUID } = await import('node:crypto');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  // Мест должно стать больше восьми, чтобы в переключателе появился поиск.
  for (const name of [WARSAW, 'Чиланзар', 'Юнусабад', 'Мирзо-Улугбек']) {
    const r = await createLocation(w.ctx.admin, { idempotencyKey: randomUUID(), name, type: 'restaurant' });
    if (!r.ok) throw new Error(`seed: ${r.error.code}`);
  }
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const noHorizontalScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

test('«Обзор сети»: одна чёрная карточка, не больше четырёх плиток, слоты, «Все показатели» ведут к полной панели', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a');
  await expect(page.locator('[data-kpi="dark"]')).toHaveCount(1);
  // Плитка «Зарплатный проект» (tile-payroll) в 4 итога не входит (U-18, M-98).
  expect(await page.locator('[data-testid^="tile-"]:not([data-testid^="tile-payroll"])').count()).toBeLessThanOrEqual(4);
  await expect(page.locator('[data-slot="payroll"]')).toHaveCount(1);
  await expect(page.locator('[data-slot="founders"]')).toHaveCount(1);
  await noHorizontalScroll(page);
  await page.getByRole('link', { name: OV.allIndicators }).click();
  await expect(page).toHaveURL(/\/a\/indicators\?/);
  for (const id of ['received', 'discrepancies', 'priceGrowth', 'openAlerts', 'inTransit', 'writtenOff', 'withoutTask', 'withoutReceipt', 'photoFlagged', 'unsigned', 'byAdmin']) {
    await expect(page.getByTestId(`tile-${id}`), id).toBeVisible();
  }
  await expect(page.getByTestId('daily-chart')).toBeVisible();
  await noHorizontalScroll(page);
});

test('«Карта проектов»: плитки всех точек за вчера; нажатие входит в пространство точки', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/map');
  await expect(page.getByTestId('map-date')).toBeVisible();
  await expect(page.locator('[data-testid^="project-"]')).toHaveCount(9);
  await noHorizontalScroll(page);
  await page.locator('[data-testid^="project-"]').filter({ hasText: WARSAW }).click();
  await expect(page).toHaveURL(/\/l$/);
  const actAs = (await page.context().cookies()).find((c) => c.name === 'act_as')?.value;
  expect(actAs).toMatch(/^[0-9a-f-]{36}$/); // выбранное место — id точки, как у переключателя
});

test('«Руководителям»: группы по REPORT_GROUPS, копий журнала и справочников нет; «Склады и товары → Отчёты» — одна группа', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/reports');
  for (const group of ['money', 'goods', 'purchasing', 'control']) await expect(page.getByTestId(`report-group-${group}`)).toBeVisible();
  await expect(page.getByTestId('report-group-goods')).toContainText('Остатки');
  for (const copy of ['Журнал', 'Тревоги', 'Предложения', 'Товары', 'Поставщики', 'Логины']) {
    await expect(page.getByRole('link', { name: copy, exact: true }), copy).toHaveCount(0);
  }
  await page.goto('/a/reports?group=goods');
  await expect(page.getByTestId('report-group-goods')).toBeVisible();
  await expect(page.locator('[data-testid^="report-group-"]')).toHaveCount(1);
  await noHorizontalScroll(page);
});

test('вкладки разделов: «Склады и товары» и «Закупки и заявки» — на своих адресах; справочники — внутри раздела', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/reports/balances');
  await expect(page.getByRole('link', { name: NAV.tab.products, exact: true }).filter({ visible: true }).first()).toBeVisible();
  await page.getByRole('link', { name: NAV.tab.products, exact: true }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/a\/directory\/products$/);
  await expect(page.getByRole('link', { name: NAV.tab.minStock, exact: true }).filter({ visible: true }).first()).toBeVisible();
  await page.goto('/a/directory/suppliers');
  await expect(page.getByRole('link', { name: NAV.tab.purchases, exact: true }).filter({ visible: true }).first()).toBeVisible();
  await page.goto('/a/directory/users');
  await expect(page.getByRole('link', { name: NAV.tab.workers, exact: true }).filter({ visible: true }).first()).toBeVisible();
  await noHorizontalScroll(page);
});

test('«Сравнение ресторанов»: рестораны и Маркет, склада и цеха нет', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/compare');
  await expect(page.getByTestId('table-locations_compare')).toBeVisible();
  await expect(page.getByTestId('table-locations_compare')).toContainText(WARSAW);
  await expect(page.getByTestId('table-locations_compare')).not.toContainText('Склад');
  await noHorizontalScroll(page);
});

test('поиск в переключателе: мест больше восьми — «вар» оставляет «Варшавское Шоссе», выбор входит в точку', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a');
  await page.locator('[data-tour="switcher"]').filter({ visible: true }).first().click();
  const search = page.getByRole('searchbox', { name: msg('ru', 'kit').switcher.search });
  await expect(search).toBeVisible();
  await search.fill('вар');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: new RegExp(WARSAW) })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Чиланзар/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: new RegExp(WARSAW) }).click();
  await expect(page).toHaveURL(/\/l$/);
});
