import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { downloadXlsx, exportFrom, expandRows, msg, signIn } from './support/ui';

// Таск 30: «Руководителям» → денежный отчёт («Кассовая книга») → выгрузка .xlsx; журнал показывает денежные события.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const REP = msg('ru', 'reports');
let password = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { ensurePlace, postMoneyMovements, createMoneyDoc } = await import('../src/domain/money');
  const { withTx } = await import('../src/domain/platform');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const now = new Date();
  const till = await withTx((tx) => ensurePlace(tx, { kind: 'point_till', locationId: w.loc.rest1 }, now));
  await withTx((tx) => postMoneyMovements(tx, { now }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true,
    lines: [{ placeId: till, locationId: w.loc.rest1, businessDate: now.toISOString().slice(0, 10), amountDelta: 123_400, flow: 'revenue_cash' }] }));
  const main = await withTx((tx) => ensurePlace(tx, { kind: 'main_cash' }, now));
  await withTx((tx) => createMoneyDoc(tx, w.ctx.chief, { type: 'founder_payout', amount: 500, fromPlaceId: main, idempotencyKey: randomUUID() }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('Руководителям → «Кассовая книга»: строка движения и выгрузка .xlsx', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/reports');
  await expect(page.getByRole('link', { name: REP.title.cash_book }).first()).toBeVisible();
  await page.getByRole('link', { name: REP.title.cash_book }).first().click();
  await expect(page).toHaveURL(/\/a\/reports\/cash_book/);
  const table = page.getByTestId('table-cash_book');
  await expect(table).toContainText(REP.moneyFlow.revenue_cash);
  await expandRows(table);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  const file = await downloadXlsx(page, exportFrom(page, table, REP.table.export), [REP.col.flow, REP.col.amount]);
  expect(file.name).toMatch(/\.xlsx$/);
  expect(file.rows.some((r) => r[REP.col.flow] === REP.moneyFlow.revenue_cash)).toBe(true);
});

test('журнал: источник «Деньги» показывает события денежного документа', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/journal?source=money');
  await expect(page.getByTestId('table-journal')).toContainText(/created/);
});
