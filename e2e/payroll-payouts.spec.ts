import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { must, signIn } from './support/ui';
import { resetE2eDb } from './support/db';

// Таск 19: выдача зарплаты по утверждённой ведомости → подпись → история → отмена; зарплатный аванс и начальный долг из карточки сотрудника.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const MONTH = '2026-12';
const PAYOUTS = `/a/payroll?tab=payouts&month=${MONTH}`;
const MAIN_CASH_OPENING = 10_000_000;
let password = '';
let employeeId = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { makePayrollWorld } = await import('../src/testkit/payrollWorld');
  const { recordTimesheet } = await import('../src/domain/payroll');
  const { setSheetStatus } = await import('../src/domain/payroll/sheet');
  const { postOpeningBalance } = await import('../src/domain/money');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const p = await makePayrollWorld(w);
  employeeId = p.unofficial;
  for (const workDate of ['2026-12-02', '2026-12-03']) {
    must(await recordTimesheet(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, workDate,
      entries: [{ employeeId: p.unofficial, shifts: 1, hours: 8, pieces: 0 }] }));
  }
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: MAIN_CASH_OPENING }));
  must(await setSheetStatus(w.ctx.chief, { locationId: w.loc.rest1, month: MONTH, to: 'checked', expectedRevision: 0 }));
  must(await setSheetStatus(w.ctx.admin, { locationId: w.loc.rest1, month: MONTH, to: 'approved', expectedRevision: 1 }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('выдача по утверждённой ведомости, подпись, «Закрыт» только при «Выплачено», отмена возвращает ведомость', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(PAYOUTS);
  await expect(page.getByTestId('payouts-heading')).toContainText('декабрь 2026');
  await expect(page.getByTestId('payouts-empty')).toBeVisible();
  await page.getByTestId('pay-cash').first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Выдать зарплату' }).click();
  const row = page.getByTestId('payout-row').first();
  await expect(row).toBeVisible();
  await expect(row).toContainText('Наличными');
  await expect(row).toContainText('Главная касса');
  await row.getByTestId('payout-sign').click();
  await expect(row.getByTestId('payout-signed')).toBeVisible();

  await page.goto(`/a/payroll?tab=sheet&month=${MONTH}`);
  const closeButton = page.getByTestId('sheet-close');
  await expect(closeButton).toBeVisible();

  await page.goto(PAYOUTS);
  const again = page.getByTestId('payout-row').first();
  await again.getByTestId('payout-cancel').click();
  await again.getByLabel('Причина отмены').fill('выдали не тому');
  await again.getByTestId('payout-cancel-confirm').click();
  await expect(page.getByTestId('payout-row').first()).toHaveAttribute('data-status', 'cancelled');
  await page.goto(`/a/payroll?tab=sheet&month=${MONTH}`);
  await expect(page.getByTestId('sheet-close')).toHaveCount(0);
});

test('карточка сотрудника: начальный долг и зарплатный аванс', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(`/employee/${employeeId}`);
  const debt = page.getByTestId('employee-debt-form');
  await debt.locator('input[inputmode="decimal"]').fill('500');
  await debt.getByTestId('debt-submit').click();
  await expect(debt.getByTestId('debt-done')).toBeVisible();
  await expect(page.getByTestId('employee-debt')).toContainText('500');

  const advance = page.getByTestId('employee-advance');
  await advance.locator('input[inputmode="decimal"]').fill('100');
  await advance.getByRole('checkbox').check();
  await advance.getByTestId('advance-submit').click();
  await expect(advance.getByTestId('advance-done')).toBeVisible();
  await expect(advance.getByTestId('advance-print')).toHaveAttribute('href', /\/money\/doc\/[0-9a-f-]+\/print$/);
  await expect(page.getByTestId('dismiss-final-lines')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
