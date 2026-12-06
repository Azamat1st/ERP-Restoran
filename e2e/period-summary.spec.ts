import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { downloadXlsx, exportFrom, msg, signIn, visibleText } from './support/ui';

// Таск 16: «Отчёт за период» у учредителя — «Прошлая неделя» / «Прошлый месяц» ставят период в адрес, строки точек,
// «Без точки» и итог сети видны, выгрузка .xlsx отдаёт те же строки и итог. Деньги кладутся движениями прямо в erp_e2e.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

type Range = { from: string; to: string };
const REP = msg('ru', 'reports');
const REST1_IN = 1_234_00; // выручка наличными Ресторана 1 в последний день прошлой недели
const DEPOSIT = 5_000_00; // взнос учредителя без точки в первый день прошлого месяца
let password = '';
let week: Range;
let month: Range;

const inRange = (day: string, r: Range) => day >= r.from && day <= r.to;
/** Ожидаемый приход Ресторана 1 и сети за период — по датам посева, а не запросом отчёта. */
const expected = (r: Range) => {
  const rest1 = inRange(week.to, r) ? REST1_IN : 0;
  return { rest1: rest1 / 100, network: (rest1 + (inRange(month.from, r) ? DEPOSIT : 0)) / 100 };
};

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { getSettings } = await import('../src/domain/catalog');
  const { ensurePlace, postMoneyMovements } = await import('../src/domain/money');
  const { withTx } = await import('../src/domain/platform');
  const { localDateIn, previousMonth, previousWeek } = await import('../src/domain/platform/businessDay');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const now = new Date();
  const today = localDateIn(now, (await getSettings()).timezone);
  week = previousWeek(today);
  month = previousMonth(today);
  const till = await withTx((tx) => ensurePlace(tx, { kind: 'point_till', locationId: w.loc.rest1 }, now));
  const main = await withTx((tx) => ensurePlace(tx, { kind: 'main_cash' }, now));
  await withTx((tx) => postMoneyMovements(tx, { now }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true,
    lines: [{ placeId: till, locationId: w.loc.rest1, businessDate: week.to, amountDelta: REST1_IN, flow: 'revenue_cash' }] }));
  await withTx((tx) => postMoneyMovements(tx, { now }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true,
    lines: [{ placeId: main, businessDate: month.from, amountDelta: DEPOSIT, flow: 'founder_deposit' }] }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

/** Кнопка периода ставит даты в адрес и помечается текущей; таблица показывает точки, «Без точки» и итог сети. */
async function choosePreset(page: Page, testId: string, range: Range) {
  await page.getByTestId(testId).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('period_from')).toBe(range.from);
  await expect.poll(() => new URL(page.url()).searchParams.get('period_to')).toBe(range.to);
  await expect(page.getByTestId(testId)).toHaveAttribute('aria-current', 'true');
  const table = page.getByTestId('table-period_summary');
  for (const name of ['Ресторан 1', 'Ресторан 2', 'Маркет', 'Склад', 'Цех', REP.noLocation, REP.table.totals]) {
    await expect(visibleText(table, name)).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  return table;
}

test('учредитель: «Прошлая неделя» и «Прошлый месяц» ставят период, строки точек и итог сети, выгрузка .xlsx', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/reports');
  await page.getByRole('link', { name: REP.title.period_summary }).first().click();
  await expect(page).toHaveURL(/\/a\/reports\/period_summary/);

  await choosePreset(page, 'preset-prev-week', week);
  await expect(page.getByTestId('preset-prev-month')).not.toHaveAttribute('aria-current', 'true');

  const table = await choosePreset(page, 'preset-prev-month', month);
  await expect(page.getByTestId('preset-prev-week')).not.toHaveAttribute('aria-current', 'true');
  const file = await downloadXlsx(page, exportFrom(page, table, REP.table.export), [REP.col.location, REP.col.moneyIn]);
  expect(file.name).toMatch(/\.xlsx$/);
  const row = (name: string) => file.rows.find((r) => r[REP.col.location] === name);
  const sums = expected(month);
  expect(Number(row('Ресторан 1')?.[REP.col.moneyIn])).toBe(sums.rest1);
  expect(row(REP.noLocation)).toBeDefined();
  expect(Number(row(REP.table.totals)?.[REP.col.moneyIn])).toBe(sums.network);
  expect(Number(row(REP.table.totals)?.[REP.col.turnover])).toBe(sums.network);
});
