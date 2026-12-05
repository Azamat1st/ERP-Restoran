import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, signIn } from './support/ui';

// Таск 11: менеджер кассы снимает кассу точки слепым пересчётом, управляющий подтверждает своим входом,
// расхождение видно тревогой у учредителя; печать акта открывается. Данные — доменными функциями в erp_e2e.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const T = msg('ru', 'transfers');
const COUNTED_RUB = 900;
const BOOK_KOPECKS = 100_000;
let password = '';
let rest1Id = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { postOpeningBalance } = await import('../src/domain/money');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  rest1Id = w.loc.rest1;
  const posted = await postOpeningBalance(w.ctx.chief, { idempotencyKey: crypto.randomUUID(), place: { kind: 'point_till', locationId: rest1Id }, amount: BOOK_KOPECKS });
  if (!posted.ok) throw new Error(posted.error.code);
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const noHorizontalScroll = async (page: import('@playwright/test').Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test('снятие кассы: слепой пересчёт → подтверждение управляющим → тревога о расхождении → акт к печати', async ({ page }) => {
  // менеджер кассы: на главной одна чёрная карточка с деньгами на руках
  await signIn(page, 'cashman', password);
  await page.goto('/cash');
  await expect(page.locator('[data-kpi="dark"]')).toHaveCount(1);
  await expect(page.getByTestId('home-card')).toContainText(T.home.onHand);

  // слепо: на форме нет книги, она приходит после записи
  await page.goto(`/cash/transfers?location=${rest1Id}`);
  await expect(page.getByTestId('pickup-form')).not.toContainText(T.ui.book);
  await page.locator('input[name="counted"]').fill(String(COUNTED_RUB));
  await page.getByRole('button', { name: T.ui.record, exact: true }).click();
  await expect(page.getByTestId('pickup-result')).toContainText(T.ui.book);
  await expect(page.getByTestId('pickup-diff')).toContainText('100');
  await noHorizontalScroll(page);

  // управляющий: подтверждает своим входом, сверки отправителя не видит
  await signIn(page, 'rest1', password);
  await page.goto('/l/transfers');
  await expect(page.getByTestId('transfer-list')).not.toContainText(T.ui.diff);
  await page.getByRole('button', { name: T.ui.confirm, exact: true }).click();
  await expect(page.getByText(T.status.done).first()).toBeVisible();
  await noHorizontalScroll(page);

  // учредитель: расхождение видно тревогой; акт печатается
  await signIn(page, 'admin', password);
  await page.goto('/a/alerts');
  await expect(page.getByText(msg('ru', 'alerts').type.cash_discrepancy).first()).toBeVisible();
  await page.goto('/a/money/accounts?tab=transfers');
  await page.getByRole('link', { name: T.ui.act }).first().click();
  await expect(page.getByTestId('print-sheet')).toContainText(T.docType.cash_pickup);
  await expect(page.getByTestId('print-signatures')).toBeVisible();
});
