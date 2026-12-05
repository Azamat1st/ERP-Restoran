import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { cameraShot, msg, pressPin, signIn } from './support/ui';

// Таск 08: смена и отчёт дня с телефона управляющего — открыть слепым пересчётом, внести выручку, закрыть вдвоём по PIN, сдать.
// Черновик переживает перезагрузку, неверный PIN показывает ошибку. Данные кладутся доменными функциями прямо в erp_e2e.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const R = msg('ru', 'cash').report;
const COMMON = msg('ru', 'common');
const OPENED_RUB = 1000;
const CASH_RUB = 5000;
const CARD_RUB = 7000;
const WRONG_PIN = '9999';
let password = '';
let workerPin = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { getDb } = await import('../src/db/client');
  const { locations } = await import('../src/db/schema');
  const { eq } = await import('drizzle-orm');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  workerPin = w.workers.rest1Worker.pin;
  await getDb().update(locations).set({ hasCashRegister: true }).where(eq(locations.id, w.loc.rest1));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const noHorizontalScroll = async (page: import('@playwright/test').Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test('открыть смену, внести выручку, закрыть вдвоём и сдать; черновик и неверный PIN', async ({ page }) => {
  await signIn(page, 'rest1', password);
  await page.goto('/l/report');
  await page.locator('input[name="opened"]').fill(String(OPENED_RUB));
  await page.getByRole('button', { name: R.open, exact: true }).click();
  await expect(page.getByTestId('opened')).toContainText('Сдано прошлой сменой');
  await expect(page.getByTestId('opened')).toContainText(R.openedGapNote);
  await page.getByRole('button', { name: R.continue }).click();

  // выручка: наличные с Z и фото, карта
  await page.locator('input[name^="cash-"]').fill(String(CASH_RUB));
  await page.locator('input[name^="z-"]').fill('41');
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'z.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await expect(page.getByText(R.photoAttached.replace('{label}', R.zPhoto))).toBeVisible();
  await page.locator('input[name^="card-"]').first().fill(String(CARD_RUB));
  await expect(page.getByTestId('gaps')).toBeVisible();
  await noHorizontalScroll(page);

  // черновик переживает перезагрузку
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByRole('button', { name: COMMON.draft.restore }).click();
  await expect(page.locator('input[name^="cash-"]')).toHaveValue(String(CASH_RUB));
  await expect(page.getByText(R.photoAttached.replace('{label}', R.zPhoto))).toBeVisible();

  // закрытие вдвоём: неверный PIN — ошибка, верный — «ожидалось» и разница
  await page.locator('input[name="closing"]').fill(String(OPENED_RUB + CASH_RUB));
  await page.locator('select[name="signer"]').selectOption({ index: 1 });
  await page.getByRole('button', { name: R.confirmCount }).click();
  await pressPin(page, WRONG_PIN, COMMON.pin.submit);
  await expect(page.getByText('Неверный PIN')).toBeVisible();
  await pressPin(page, workerPin, COMMON.pin.submit);
  await expect(page.getByTestId('closing-result')).toContainText('Ожидалось');

  // сдача
  await page.getByRole('button', { name: R.submit, exact: true }).click();
  await expect(page.getByTestId('shift-done')).toContainText(R.submittedTag);
  await page.getByRole('link', { name: R.openCard }).click();
  await expect(page.getByTestId('daily-report')).toContainText('Выручка');
  await noHorizontalScroll(page);
});
