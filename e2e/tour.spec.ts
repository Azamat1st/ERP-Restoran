import { expect, type Page, test } from '@playwright/test';
import { enableTourFor, resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 21 (U-36 – U-38, U-41): знакомство при первом входе. Остальные спеки идут с пройденным знакомством
// (триггер в erp_e2e, см. support/db.ts); здесь оно включено явно.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });

const CALL = 'Нажмите, чтобы узнать, что здесь';
const layerOf = (page: Page) => page.locator('[data-tour-layer]');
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

async function startTour(page: Page, login: string) {
  await enableTourFor(login);
  await signIn(page, login, password);
  await expect(layerOf(page).getByText(CALL)).toBeVisible();
}

/** Нажатие мышью в центр подсвеченной кнопки (фокус стоит на ней). */
async function tapHighlighted(page: Page) {
  const box = await page.locator(':focus').first().boundingBox();
  if (!box) throw new Error('подсвеченная кнопка без размеров');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function expectNoTour(page: Page) {
  await page.waitForLoadState('load');
  await page.waitForTimeout(1500);
  await expect(layerOf(page)).toHaveCount(0);
}

test('первый вход: нажатие на подсвеченную кнопку объясняет без перехода; после «Готово» не повторяется', async ({ page }) => {
  await startTour(page, 'rest1');
  const home = page.url();
  const total = Number(/из (\d+)/.exec(await layerOf(page).getByText(/Шаг 1 из \d+/).innerText())?.[1]);
  expect(total).toBeGreaterThan(8);
  for (let step = 1; step <= total; step += 1) {
    await expect(layerOf(page).getByText(`Шаг ${step} из ${total}`).first()).toBeVisible();
    await tapHighlighted(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(page.url()).toBe(home);
    const next = dialog.getByRole('button', { name: step === total ? 'Готово' : 'Дальше', exact: true });
    await expect(next).toBeFocused();
    await next.click();
  }
  await expect(layerOf(page)).toHaveCount(0);
  await page.reload();
  await expectNoTour(page);
  await signIn(page, 'rest1', password);
  await expectNoTour(page);
});

test('клавиатура: фокус на кнопке, Enter объясняет, Esc пропускает и запоминает', async ({ page }) => {
  await startTour(page, 'rest2');
  await expect(page.locator(':focus')).toHaveAttribute('aria-describedby', /.+/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Пропустить экскурсию' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(layerOf(page)).toHaveCount(0);
  await page.reload();
  await expectNoTour(page);
});

test('нажатие мимо подсвеченной кнопки ничего не делает', async ({ page }) => {
  await startTour(page, 'market');
  const viewport = page.viewportSize();
  await page.mouse.click(2, (viewport?.height ?? 600) - 2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(layerOf(page).getByText(CALL)).toBeVisible();
});

test('Профиль → «Пройти знакомство заново» возвращает экскурсию главной', async ({ page }) => {
  await startTour(page, 'warehouse');
  await page.keyboard.press('Escape');
  await expect(layerOf(page)).toHaveCount(0);
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Пройти знакомство заново' }).click();
  await expect(layerOf(page).getByText(CALL)).toBeVisible();
});

test('учредитель на компьютере: в экскурсии все пункты боковой панели', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'боковая панель — только на компьютере');
  await startTour(page, 'admin');
  const total = Number(/из (\d+)/.exec(await layerOf(page).getByText(/Шаг 1 из \d+/).innerText())?.[1]);
  expect(total).toBeGreaterThanOrEqual(17);
});

// Таск 32 (U-39, U-40): экскурсия раздела по его кнопкам и лист «?» с теми же объяснениями. Идёт на phone и desktop.
test('раздел: экскурсия по кнопкам экрана, один раз; «?» перечисляет те же объяснения', async ({ page }) => {
  await startTour(page, 'rest1');
  await page.keyboard.press('Escape');
  await expect(layerOf(page)).toHaveCount(0);

  await page.goto('/l/report');
  await expect(layerOf(page).getByText(CALL)).toBeVisible();
  const section = page.url();
  const total = Number(/из (\d+)/.exec(await layerOf(page).getByText(/Шаг 1 из \d+/).innerText())?.[1]);
  expect(total).toBeGreaterThan(1);
  await tapHighlighted(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(page.url()).toBe(section);
  await dialog.getByRole('button', { name: 'Пропустить экскурсию' }).click();
  await expect(layerOf(page)).toHaveCount(0);
  await page.reload();
  await expectNoTour(page);

  await page.getByRole('button', { name: /^Справка/ }).first().click();
  const list = page.getByTestId('help-buttons');
  await expect(list).toBeVisible();
  await expect(list.locator('[data-help-button]')).toHaveCount(total);
});
