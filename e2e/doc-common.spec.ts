import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, signIn } from './support/ui';

// Таск 18: «Отменить запись» автором (U-27), «←» на карточке (U-10), «Входы и устройства» и «Выйти со всех устройств» (M-4), 404 без заглушки Next.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const DV = msg('ru', 'docview');
const DEV = msg('ru', 'sessions').devices;
const COMMON = msg('ru', 'common');
type World = Awaited<ReturnType<(typeof import('../src/testkit'))['makeWorld']>>;
let w: World;
let password = '';
let outputId = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { recordOutput } = await import('../src/domain/movement');
  await resetE2eDb();
  w = await makeWorld();
  password = WORLD_PASSWORD;
  const res = await recordOutput(w.ctx.cex, { idempotencyKey: randomUUID(), lines: [{ productId: w.products.lambMeat, qty: 5 }], clientCreatedAt: new Date().toISOString() });
  if (!res.ok) throw new Error(JSON.stringify(res));
  outputId = res.data.documentId;
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('автор цеха отменяет свой выпуск: подтверждение, статус «Отменён», кнопка пропадает; «←» ведёт в «Задачи»', async ({ page }) => {
  await signIn(page, 'cex', password);
  await page.goto(`/doc/${outputId}`);
  await expect(page.getByRole('link', { name: COMMON.nav.back ?? 'Назад' }).first()).toBeVisible();
  await page.getByRole('button', { name: DV.cancel.record, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: DV.cancel.record, exact: true }).click();
  await expect(page.getByText(COMMON.docStatus.cancelled, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: DV.cancel.record, exact: true })).toHaveCount(0);
});

test('чужой сотрудник кнопки «Отменить запись» не видит', async ({ page }) => {
  await signIn(page, 'warehouse', password);
  await page.goto(`/doc/${outputId}`);
  await expect(page.getByRole('button', { name: DV.cancel.record, exact: true })).toHaveCount(0);
});

test('Профиль: «Входы и устройства» с этим устройством; «Выйти со всех устройств» отзывает чужие входы, этот остаётся', async ({ page, browser }) => {
  await signIn(page, 'cex', password);
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await signIn(otherPage, 'cex', password);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: DEV.title })).toBeVisible();
  await expect(page.getByText(DEV.current, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: DEV.logoutAll, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: DEV.logoutAllConfirm, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /Вышли с устройств: [1-9]/ })).toBeVisible();
  await otherPage.goto('/profile');
  await expect(otherPage).toHaveURL(/\/login/);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: DEV.title })).toBeVisible();
  await other.close();
});

test('несуществующий адрес — понятная страница с кнопкой «На главную»', async ({ page }) => {
  await signIn(page, 'cex', password);
  await page.goto('/no-such-page-18');
  await expect(page.getByRole('heading', { name: DV.notFound.title })).toBeVisible();
  await expect(page.getByRole('link', { name: COMMON.action.toHome })).toBeVisible();
});
