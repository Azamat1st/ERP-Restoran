import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, signIn } from './support/ui';

// Таск 29: экран учредителей — «Выручка» и четыре плитки на «Обзоре сети», блоки на «Всех показателях».
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const BOARD = msg('ru', 'foundersBoard');
let password = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  await makeWorld();
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const noHorizontalScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

test('«Обзор»: чёрная «Выручка» за вчера, «Ждут решения», четыре плитки; плитки ведут на свои экраны', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a');
  const card = page.getByTestId('home-card');
  await expect(card).toContainText(BOARD.revenue.noPlan);
  await expect(page.locator('[data-kpi="dark"]')).toHaveCount(1);
  await expect(page.getByTestId('pending-decisions')).toBeVisible();
  for (const id of ['fot', 'cash', 'accounts', 'debts']) await expect(page.getByTestId(`tile-${id}`), id).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByTestId('tile-debts').click();
  await expect(page).toHaveURL(/\/a\/reports\/supplier_debts/);
  await page.goto('/a');
  await page.getByTestId('tile-accounts').click();
  await expect(page).toHaveURL(/\/a\/money\/accounts/);
  await page.goto('/a');
  await card.click();
  await expect(page).toHaveURL(/\/a\/money\/daily\?period_from=\d{4}-\d{2}-\d{2}&period_to=/);
});

test('«Все показатели»: точки за вчера, график 30 дней с подписью плана, план-факт, календарь, выплаты, «Где деньги», товарная панель; не шире экрана', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/indicators');
  await expect(page.getByTestId('founders-indicators')).toBeVisible();
  await expect(page.getByRole('heading', { name: BOARD.ind.points })).toBeVisible();
  await expect(page.getByTestId('revenue-chart').getByText(BOARD.ind.chartPlanNone)).toBeVisible();
  await expect(page.getByTestId('revenue-chart').locator('svg[role="img"]')).toBeVisible();
  for (const id of ['plan-fact', 'payment-calendar', 'founder-payouts', 'where-money']) await expect(page.getByTestId(id), id).toBeVisible();
  await expect(page.getByRole('heading', { name: BOARD.ind.goods })).toBeVisible();
  await expect(page.getByTestId('tile-received')).toBeVisible();
  await noHorizontalScroll(page);
});
