import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 02 (R17): итог дня Маркета без ККТ на телефоне — две суммы, «Сдать итог», «Исправить итог» с причиной, «Не работали»;
// карточка отчёта показывает блок «Итог дня» без пересчётов и подписей. Терминал Маркета кладётся командой домена.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });

let password = '';

test.beforeAll(async () => {
  const { makeWorld, MONEY_WORLD_LEGAL_ENTITY_IDS, WORLD_PASSWORD } = await import('../src/testkit');
  const { upsertTerminal } = await import('../src/domain/money/refs/banking');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const made = await upsertTerminal(w.ctx.admin, { idempotencyKey: randomUUID(), locationId: w.loc.market, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 });
  if (!made.ok) throw new Error(`terminal: ${made.error.messageKey}`);
});

const fitsScreen = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('Маркет без ККТ сдаёт итог дня двумя суммами и исправляет его с причиной', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'итог дня Маркета — экран телефона');
  await signIn(page, 'market', password);
  await page.goto('/l/report');
  await expect(page.getByTestId('day-total')).toBeVisible();
  await expect(page.getByText('Открыть смену')).toHaveCount(0);
  // подпись MoneyInput кита не связана с полем — поля по имени
  await page.locator('input[name="cash"]').fill('300');
  await page.locator('input[name="card"]').fill('1000');
  expect(await fitsScreen(page)).toBe(true);
  await page.getByRole('button', { name: 'Сдать итог' }).click();

  const done = page.getByTestId('day-total-done');
  await expect(done.getByText('Итог сдан')).toBeVisible();
  await expect(done.getByTestId('day-total-block')).toContainText(/Наличные: 300.*Карта: 1\s?000/);

  await done.getByRole('button', { name: 'Исправить итог' }).click();
  const form = page.getByTestId('day-total-revise-form');
  await form.locator('input[name="cash"]').fill('350');
  await form.getByLabel('Причина правки').fill('Опечатка в сумме');
  await form.getByRole('button', { name: 'Сохранить правку' }).click();
  await expect(done.getByTestId('day-total-block')).toContainText(/Наличные: 350/);

  await done.getByRole('link', { name: 'Открыть отчёт дня' }).click();
  const card = page.getByTestId('daily-report');
  await expect(card.getByTestId('day-total-block')).toContainText(/Наличные: 350.*Карта: 1\s?000/);
  await expect(card.getByText('Принято', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('report-history')).toContainText('Опечатка в сумме');
  expect(await fitsScreen(page)).toBe(true);
});

test('«Не работали»: Маркет сдаёт вчерашний день нерабочим', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'итог дня Маркета — экран телефона');
  await signIn(page, 'market', password);
  await page.goto('/l/report');
  await page.getByRole('link', { name: 'Вчера' }).click();
  await page.getByTestId('day-total-not-worked').click();
  await page.getByRole('button', { name: 'Сдать как нерабочую' }).click();
  await expect(page.getByTestId('day-total-done').getByText('Нерабочая смена')).toBeVisible();
});
