import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { must, signIn } from './support/ui';

// Таск 27 (M-63, M-64, M-66): гл. бухгалтер создаёт выплату выше порога → два учредителя подписывают → выплата в сводке; плановый платёж виден в календаре.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const FLOW = '/a/money/flow';
const isoDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const AMOUNT = /400[\s  ]?000/;
let password = '';
let rest1 = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { postOpeningBalance } = await import('../src/domain/money');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  rest1 = w.loc.rest1;
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: 500_000_000 }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const card = (page: Page) => page.getByTestId('founders-list').locator('[data-testid^="payout-"][data-status]').first();

test('гл. бухгалтер создаёт выплату 400 000 выше порога; ждёт двух подписей', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(`${FLOW}?tab=payouts`);
  const form = page.getByTestId('payout-form');
  await form.getByLabel('Кому').selectOption({ label: 'Админ 1' });
  await form.getByLabel('Сумма').fill('400000');
  await form.getByRole('button', { name: 'Создать выплату' }).click();
  await expect(card(page)).toContainText('Ждёт подписи', { timeout: 30_000 });
  await expect(card(page)).toContainText('нужны оба учредителя');
  await expect(card(page).getByRole('button', { name: 'Подтвердить' })).toHaveCount(0);
});

test('получатель не открывает подпись; второй учредитель подписывает первым, получатель — вторым; выплата в сводке', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto(`${FLOW}?tab=payouts`);
  await expect(card(page)).toContainText('Ждёт подписи');
  await expect(page.getByRole('button', { name: 'Подтвердить' })).toHaveCount(0);
  await expect(page.getByTestId('takeable-note')).toContainText('плановые платежи на 14 дней вперёд, включая просроченные');

  await signIn(page, 'admin2', password);
  await page.goto(`${FLOW}?tab=payouts`);
  await page.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(card(page)).toContainText('подписей: 1 из 2', { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Подтвердить' })).toHaveCount(0);

  await signIn(page, 'admin', password);
  await page.goto(`${FLOW}?tab=payouts`);
  await page.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(card(page)).toHaveAttribute('data-status', 'done', { timeout: 30_000 });
  await expect(card(page)).toContainText('Выплачена');
  await expect(page.getByTestId('kpi-ytd')).toContainText(AMOUNT);
  await expect(page.getByTestId('founders-months')).toContainText(AMOUNT);
});

test('плановый платёж создаётся и виден в календаре рядом с календарём заявок', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(`${FLOW}?tab=planned`);
  const form = page.getByTestId('planned-form');
  await form.getByLabel('Срок').fill(isoDay(3));
  await form.getByLabel('Сумма').fill('25000');
  await form.getByLabel('ИП').selectOption({ label: '[демо] ИП-1' });
  await form.getByLabel('За что').fill('Налог УСН');
  await form.getByRole('button', { name: 'Добавить' }).click();
  await expect(page.getByTestId('planned-open')).toContainText('Налог УСН', { timeout: 30_000 });
  await page.goto(`${FLOW}?tab=calendar`);
  await expect(page.getByTestId('calendar-planned')).toContainText('Налог УСН');
  await expect(page.getByTestId('payment-calendar')).toBeVisible();
});

test('плановый платёж отменяется с причиной и уходит из календаря', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(`${FLOW}?tab=planned`);
  const row = page.getByTestId('planned-Налог УСН');
  await row.getByLabel('Причина отмены').fill('Налог перенесли');
  await row.getByRole('button', { name: 'Отменить' }).click();
  await expect(page.getByTestId('planned-open')).not.toContainText('Налог УСН', { timeout: 30_000 });
  await page.goto(`${FLOW}?tab=calendar`);
  await expect(page.getByTestId('calendar-planned')).toHaveCount(0);
});

// Таск 20 (R49, R50): платёж точки — блоки «Платежи точки» и «Общесетевые», прогноз денег точки с датой нехватки.
test('платёж точки виден в «Платежи точки», прогноз показывает нехватку', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(`${FLOW}?tab=planned&location=${rest1}`);
  const form = page.getByTestId('planned-form');
  await expect(form.getByLabel('Точка или вся сеть')).toHaveValue(rest1);
  await form.getByLabel('Срок').fill(isoDay(2));
  await form.getByLabel('Сумма').fill('15000');
  await form.getByLabel('ИП').selectOption({ label: '[демо] ИП-1' });
  await form.getByLabel('За что').fill('Аренда точки');
  await form.getByRole('button', { name: 'Добавить' }).click();
  await expect(page.getByTestId('planned-point')).toContainText('Аренда точки', { timeout: 30_000 });
  await expect(page.getByTestId('planned-network')).toBeVisible();
  await expect(page.getByTestId('forecast-verdict')).toContainText('Денег не хватит');
  await expect(page.getByTestId('forecast-verdict')).toContainText('Аренда точки');
  await page.getByRole('link', { name: '30 дней' }).click();
  await expect(page.getByTestId('point-forecast')).toContainText('Прогноз на 30 дней', { timeout: 30_000 });
});

test('страницы вкладок не шире экрана 360 px', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.setViewportSize({ width: 360, height: 800 });
  for (const tab of ['payouts', 'planned', 'calendar', `planned&location=${rest1}`]) {
    await page.goto(`${FLOW}?tab=${tab}`);
    await expect(page.locator('main, [data-testid]').first()).toBeVisible();
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(wide, `вкладка ${tab} шире экрана`).toBe(false);
  }
});
