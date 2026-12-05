import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, signIn } from './support/ui';

// Таск 03 (кит D·Nur): служебная страница-образец /a/kit на телефоне (Pixel 7) и компьютере. Проверяем то, что видно
// глазами и пальцем: нет прокрутки вбок, одна чёрная карточка, цели не ниже 44 и 56 px, листы подтверждения и «Отменить».
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;

test.describe.configure({ mode: 'serial' });

const KIT = msg('ru', 'kit');
const TAP = 44;
const ROW = 56;
const TILE = 96;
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

async function openSample(page: Page) {
  await signIn(page, 'admin', password);
  await page.goto('/a/kit');
  await expect(page.getByTestId('kit-sample')).toBeVisible();
}

const height = async (page: Page, testId: string) => (await page.getByTestId(testId).boundingBox())?.height ?? 0;

test('образец: нет прокрутки вбок, одна чёрная карточка, плитки и строки не ниже нормы', async ({ page }) => {
  await openSample(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'прокрутка вбок').toBeLessThanOrEqual(0);
  await expect(page.locator('[data-kpi="dark"]')).toHaveCount(1);
  expect(await height(page, 'section-demo-a')).toBeGreaterThanOrEqual(TILE);
  const rows = page.getByTestId('kit-sample').locator('a[data-tour="first-row"]');
  expect((await rows.first().boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(ROW);
  for (const name of [KIT.filters.buttonCount.replace('{count}', '1'), KIT.overflow.label]) {
    const box = await page.getByRole('button', { name }).first().boundingBox();
    expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(TAP);
  }
});

test('подтверждение: безопасная кнопка в фокусе, «Esc» ничего не отменяет, опасная кнопка делает дело', async ({ page }) => {
  await openSample(page);
  const state = page.getByTestId('kit-state');
  await page.getByRole('button', { name: '[демо] Отменить отгрузку', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: '[демо] Отменить отгрузку № 123?' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: '[демо] Не отменять' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(state).toHaveText('idle');
  await page.getByRole('button', { name: '[демо] Отменить отгрузку', exact: true }).click();
  await sheet.getByRole('button', { name: '[демо] Отменить отгрузку', exact: true }).click();
  await expect(state).toHaveText('cancelled');
});

test('«Отменить» после «Взять»: тост виден, нажатие откатывает действие', async ({ page }) => {
  await openSample(page);
  await page.getByRole('button', { name: '[демо] Взять задачу' }).click();
  const toast = page.getByRole('status').filter({ hasText: '[демо] Задача взята' });
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: KIT.undo.action }).click();
  await expect(toast).toHaveCount(0);
  await expect(page.getByTestId('kit-state')).toHaveText('released');
});

test('телефон: внизу четыре пункта; компьютер: боковая панель с активным пунктом', async ({ page }, info) => {
  await openSample(page);
  if (info.project.name === 'phone') {
    const nav = page.getByRole('navigation', { name: KIT.nav.main });
    await expect(nav.getByRole('link')).toHaveCount(3);
    await expect(nav.getByRole('button')).toHaveCount(1);
  } else {
    const side = page.locator('aside').getByRole('navigation', { name: KIT.nav.main });
    await expect(side.getByRole('link').first()).toBeVisible();
    await expect(page.getByRole('navigation', { name: KIT.nav.main }).filter({ visible: true })).toHaveCount(1);
  }
});
