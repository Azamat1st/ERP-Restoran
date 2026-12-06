import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import pg from 'pg';
import { resetE2eDb } from './support/db';

// Таск 04 (часть A2B, истории 1, 3–6, 9): управляющий Маркета с телефона — плитка «Товары магазина» стала листом,
// первым пунктом прежнее «Получено за период»; ревизия без цифр учёта → итог «Продано и потеряно» без тревоги → остаток = посчитанному.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const ru = (ns: string) => JSON.parse(readFileSync(`messages/ru/${ns}.json`, 'utf8'));
const MV = ru('movement');
const INV = MV.inventory;
const MARKET = INV.ui.market;
let password = '';
let marketId = '';

/** Маркет: первая ревизия — «Начальные остатки» (рис 20, вода 10), записана доменом; вторую проводит управляющий в браузере. */
test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { startInventory, saveInventoryCounts, finishInventory } = await import('../src/domain/movement');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
    if (!r.ok) throw new Error(`seed: ${r.error.code} ${r.error.messageKey}`);
    return r.data;
  };
  const at = () => ({ ...w.ctx.market, now: new Date() });
  const sheet = must(await startInventory(at(), { idempotencyKey: randomUUID() }));
  if (sheet.kind !== 'opening') throw new Error(`seed: первая ревизия Маркета — ${sheet.kind}`);
  must(await saveInventoryCounts(at(), { inventoryId: sheet.inventoryId,
    counts: [{ productId: w.products.rice, qty: 20 }, { productId: w.products.water, qty: 10 }] }));
  must(await finishInventory(at(), { inventoryId: sheet.inventoryId, blanks: 'keep_book' }));
  marketId = w.loc.market;
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

async function signIn(page: Page, login: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

const line = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });

/** Пункт листа плитки «Товары магазина» на главной. */
async function openFromStockTile(page: Page, label: string) {
  await page.goto('/l');
  await page.getByTestId('section-stock').tap();
  await page.getByRole('dialog').getByRole('link', { name: label, exact: true }).tap();
}

async function countRows(sql: string, params: unknown[]): Promise<number> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL_E2E });
  await client.connect();
  try {
    const r = await client.query<{ n: string }>(sql, params);
    return Number(r.rows[0].n);
  } finally {
    await client.end();
  }
}

test('телефон: Маркет — «Получено за период» на месте, ревизия без цифр учёта, «Продано и потеряно» без тревоги, остаток = посчитанному', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'ревизию проводят с телефона (история 3)');
  await signIn(page, 'market');

  // Общее решение 13: прежняя кнопка с прежней подписью — первым пунктом листа и открывает прежний отчёт.
  await page.goto('/l');
  await page.getByTestId('section-stock').tap();
  await expect(page.getByRole('dialog').getByRole('link').first()).toHaveText(MV.home.op.received);
  await page.getByRole('dialog').getByRole('link', { name: MV.home.op.received, exact: true }).tap();
  await page.waitForURL((url) => url.pathname + url.search === '/l/stock?view=received');
  await expect(page.getByRole('heading', { name: MV.stock.receivedTitle })).toBeVisible();

  // История 1: остаток Маркета по учёту — после «Начальных остатков».
  await openFromStockTile(page, MV.home.op.stock);
  await page.waitForURL((url) => url.pathname + url.search === '/l/stock');
  await expect(line(page, 'Рис')).toContainText('20');

  // История 3: «Ревизия» → «Начать ревизию» → лист без цифр учёта.
  await openFromStockTile(page, INV.marketButton);
  await page.waitForURL('**/l/inventory');
  await expect(page.getByRole('heading', { name: MARKET.title })).toBeVisible();
  await page.getByRole('button', { name: MARKET.start }).click();
  await expect(page.getByRole('heading', { name: new RegExp(MARKET.sheetTitle.replace('{number}', '\\d+')) })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('20');
  await line(page, 'Рис').locator('input').first().fill('15');
  await page.keyboard.press('Tab');
  await expect(line(page, 'Рис').getByText(INV.ui.save.saved)).toBeVisible();
  await line(page, 'Вода').locator('input').first().fill('10');
  await page.keyboard.press('Tab');
  await expect(line(page, 'Вода').getByText(INV.ui.save.saved)).toBeVisible();

  await page.getByRole('button', { name: INV.ui.finish, exact: true }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByText(MARKET.confirmTitle)).toBeVisible();
  await confirm.getByRole('button', { name: new RegExp(`^(${INV.ui.confirm.finish}|${INV.ui.confirm.keepBook})$`) }).click();

  // Истории 5–6: «Продано и потеряно», ушёл один товар, слов о тревоге нет; в базе нет расхождения и тревоги недостачи.
  await expect(page.getByRole('heading', { name: new RegExp(MARKET.resultTitle.replace('{number}', '\\d+')) })).toBeVisible();
  await expect(page.getByRole('status').first()).toHaveText(MARKET.sold);
  await expect(page.getByText(MARKET.gone.replace('{count}', '1'))).toBeVisible();
  await expect(page.getByText(INV.ui.result.alertRaised)).toHaveCount(0);
  await expect(page.getByRole('link', { name: MARKET.compare })).toHaveCount(0);
  expect(await countRows(`SELECT count(*) AS n FROM alerts WHERE type = 'inventory_shortage'`, [])).toBe(0);
  expect(await countRows(`SELECT count(*) AS n FROM discrepancies WHERE location_id = $1`, [marketId])).toBe(0);

  // После «Завершить» остаток = посчитанному.
  await page.goto('/l/stock');
  await expect(line(page, 'Рис')).toContainText('15');
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width, 'страница шире экрана').toBeLessThanOrEqual(page.viewportSize()!.width);
});
