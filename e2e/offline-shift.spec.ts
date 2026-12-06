import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { cameraShot, msg, pressPin, signIn } from './support/ui';

// Таск 31 (M.3.14, M-27): смена и фото Z без сети на собранной версии в окне телефона — очередь, service worker, один раз по возвращении связи.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 180_000 });
test.skip(({ isMobile }) => !isMobile, 'телефонное окно');

const R = msg('ru', 'cash').report;
const COMMON = msg('ru', 'common');
const OFFLINE = msg('ru', 'offline');
const OPENED_RUB = 1000;
const CASH_RUB = 5000;
const CARD_RUB = 7000;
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

async function submittedShifts() {
  const { getDb } = await import('../src/db/client');
  const { shifts, zReports } = await import('../src/db/schema');
  const { eq } = await import('drizzle-orm');
  const rows = await getDb().select().from(shifts).where(eq(shifts.status, 'submitted'));
  const z = await getDb().select().from(zReports);
  return { rows, z };
}

test('чужая сессия — 401: смена из очереди не принимается под чужим владельцем', async ({ page }) => {
  await signIn(page, 'rest1', password);
  const response = await page.request.post('/api/shifts', { multipart: { payload: '{}' }, headers: { 'X-Outbox-Owner': '00000000-0000-4000-8000-000000000000', Origin: new URL(page.url()).origin } });
  expect(response.status()).toBe(401);
  expect((await response.json()).error.code).toBe('UNAUTHENTICATED');
});

test('смена и фото Z без сети уходят сами при возвращении связи, один раз', async ({ page, context }) => {
  await signIn(page, 'rest1', password);
  await page.goto('/l/report');
  await page.locator('input[name="opened"]').fill(String(OPENED_RUB));
  await page.getByRole('button', { name: R.open, exact: true }).click();
  await expect(page.getByTestId('opened')).toBeVisible();
  // оболочка кладётся в кэш при переходе: заходим заново, уже с открытой сменой
  await page.goto('/l/report');
  await expect.poll(() => page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const hit = navigator.serviceWorker.controller !== null ? await caches.match('/l/report') : undefined;
    const html = hit ? await hit.text() : '';
    return { controlled: navigator.serviceWorker.controller !== null, cached: html.length, closing: html.includes('name=\\"closing\\"') || html.includes('name="closing"'), marker: html.includes('data-offline-shell') };
  }), { timeout: 30_000 }).toMatchObject({ controlled: true, closing: true });

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('input[name^="cash-"]')).toBeVisible();
  await page.locator('input[name^="cash-"]').fill(String(CASH_RUB));
  await page.locator('input[name^="z-"]').fill('41');
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'z.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await expect(page.getByText(OFFLINE.shift.photoSaved)).toBeVisible();
  await page.locator('input[name^="card-"]').first().fill(String(CARD_RUB));
  await page.locator('input[name="closing"]').fill(String(OPENED_RUB + CASH_RUB));
  await page.locator('select[name="signer"]').selectOption({ index: 1 });
  await page.getByRole('button', { name: R.confirmCount }).click();
  await pressPin(page, workerPin, COMMON.pin.submit);
  await expect(page.getByTestId('closing-result')).toContainText('Ожидалось');
  await page.getByRole('button', { name: R.submit, exact: true }).click();

  const queued = page.getByTestId('shift-queued');
  await expect(queued).toHaveAttribute('data-state', 'pending');
  await expect(queued).toContainText(OFFLINE.shift.queued);
  await page.reload(); // перезагрузка без сети: смена по-прежнему «ждёт отправки», форму второй раз не показываем
  await expect(page.getByTestId('shift-queued')).toHaveAttribute('data-state', 'pending');
  expect((await submittedShifts()).rows).toHaveLength(0);

  await context.setOffline(false);
  await expect(page.getByTestId('shift-done')).toContainText(R.submittedTag, { timeout: 60_000 });
  const { rows, z } = await submittedShifts();
  expect(rows).toHaveLength(1);
  expect(z).toHaveLength(1);
  expect(rows[0].clientSubmittedAt).not.toBeNull();
  await page.reload();
  await expect(page.getByTestId('shift-done')).toBeVisible();
  expect((await submittedShifts()).rows).toHaveLength(1);
});
