import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, signIn } from './support/ui';

// Таск 05: переключатель места, «Разделы», «Задачи», главные новых ролей, старые адреса (U-7 – U-12, U-23 – U-25, U-43).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const NAV = msg('ru', 'nav');
const COMMON = msg('ru', 'common');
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

const switcherIn = (page: import('@playwright/test').Page) => page.getByTestId('sections').locator('[data-tour="switcher"]');

test('/notifications отвечает 307 на «Задачи», /a/directory — на «Доступы»', async ({ page }) => {
  const old = await page.request.get('/notifications', { maxRedirects: 0 });
  expect(old.status()).toBe(307);
  expect(new URL(old.headers().location ?? '', 'http://x').pathname).toBe('/tasks');
  await signIn(page, 'admin', password);
  await page.goto('/a/directory');
  await expect(page).toHaveURL(/\/a\/directory\/users$/);
  await page.goto('/notifications');
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.locator('header h1')).toHaveText(NAV.tasksPage.title);
});

test('учредитель выбирает место в переключателе, выбор переживает перезагрузку, адрес сети возвращает в сеть', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/sections');
  await expect(switcherIn(page)).toContainText(NAV.switcher.network);
  await switcherIn(page).click();
  await page.getByRole('dialog').getByRole('button', { name: /Ресторан 1/ }).click();
  await page.waitForURL((url) => url.pathname === '/l');
  await page.waitForLoadState('networkidle'); // переход после выбора места дописывает cookie до того, как страница стихнет
  await page.goto('/sections');
  await expect(switcherIn(page)).toContainText('Ресторан 1');
  await page.reload();
  await expect(switcherIn(page)).toContainText('Ресторан 1');
  await page.goto('/a/journal');
  await page.goto('/sections');
  await expect(switcherIn(page)).toContainText(NAV.switcher.network);
});

test('сотрудник видит одно место без выбора, внизу четыре пункта; чужой пространство — «Нет доступа»', async ({ page }, info) => {
  await signIn(page, 'rest1', password);
  await page.goto('/sections');
  await expect(switcherIn(page)).toContainText('Ресторан 1');
  await expect(switcherIn(page).locator('xpath=self::button')).toHaveCount(0);
  if (info.project.name === 'phone') {
    const bottom = page.getByRole('navigation', { name: msg('ru', 'kit').nav.main });
    await expect(bottom.getByRole('link')).toHaveCount(4);
    await expect(bottom.getByRole('link', { name: new RegExp(`^${NAV.tasks}`) })).toBeVisible();
  }
  for (const path of ['/a', '/ip', '/cash', '/p']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: COMMON.noAccess.title }), path).toBeVisible();
  }
});

for (const [login, home, role] of [['ipacc', '/ip', 'ip_accountant'], ['cashman', '/cash', 'cash_manager'], ['chief', '/a', 'chief_accountant']] as const) {
  test(`${role}: главная ${home} — одна чёрная карточка, не больше 8 плиток, «Сегодня»`, async ({ page }) => {
    await signIn(page, login, password);
    await expect(page).toHaveURL(new RegExp(`${home}$`));
    if (role !== 'chief_accountant') {
      await expect(page.locator('[data-kpi="dark"]')).toHaveCount(1);
      expect(await page.locator('[data-testid^="section-"]').count()).toBeLessThanOrEqual(8);
      await expect(page.getByRole('heading', { name: msg('ru', 'kit').today.title })).toBeVisible();
    }
    const other = home === '/ip' ? '/cash' : '/ip';
    await page.goto(other);
    await expect(page.getByRole('heading', { name: COMMON.noAccess.title })).toBeVisible();
  });
}

test('«Разделы» каждой роли: все пункты открываются без 404', async ({ page }) => {
  for (const login of ['admin', 'chief', 'ipacc', 'cashman', 'rest1', 'market', 'purchaser', 'warehouse', 'cex']) {
    await signIn(page, login, password);
    await page.goto('/sections');
    const hrefs = await page.getByTestId('sections').locator('a[data-testid^="section-"]').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    expect(hrefs.length, login).toBeGreaterThan(0);
    for (const href of hrefs) {
      const response = await page.goto(href);
      expect(response?.status(), `${login} ${href}`).toBeLessThan(400);
      await expect(page.getByRole('heading', { name: /404|не найден/i }), `${login} ${href}`).toHaveCount(0);
    }
  }
});
