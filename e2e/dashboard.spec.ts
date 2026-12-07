import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { expandRows } from './support/ui';
import { resetE2eDb } from './support/db';

// Таск 11, половина B: панель /a (§12, истории 86, 87; §13 «решение тревоги — 0 экранов»), «Показать в журнале» (история 84),
// D08 — /history у админа ведёт на журнал. Данные кладутся командами домена прямо в erp_e2e.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const MINUTE = 60_000;
const JOURNAL_WINDOW = 30 * MINUTE; // ±15 минут вокруг документа
const DASH = JSON.parse(readFileSync('messages/ru/dashboard.json', 'utf8'));
const BOARD = JSON.parse(readFileSync('messages/ru/foundersBoard.json', 'utf8'));
const RCV = JSON.parse(readFileSync('messages/ru/receiving.json', 'utf8'));
/** Вид, который поднимает подготовка данных в процессе Playwright: приёмка с недостачей (закупка без истории цен тревог не даёт).
 * price_growth и другие виды закупки здесь не регистрировать: в общем воркере journal-alerts регистрирует price_growth сам,
 * а purchasing жмёт его кнопки в своём процессе — вид с пустыми кнопками ломает оба. */
const SEED_ALERT_TYPES = ['receipt_discrepancy'] as const;
let password = '';
let seed: { purchaseId: string; warehouseId: string; productId: string; admin: import('../src/domain/platform/types').Ctx };

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { submitPurchase } = await import('../src/domain/purchasing');
  const { confirmReceipt, getBlindSheet } = await import('../src/domain/receiving');
  const { registerAlertType } = await import('../src/domain/alerts');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  // Сервер регистрирует виды сам (initDomain); здесь — только чтобы raise в этом процессе знал вид (другой файл мог уже зарегистрировать).
  for (const type of SEED_ALERT_TYPES) if (!alertTypeDef(type)) registerAlertType({ type, actions: [] });
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T => {
    if (!r.ok) throw new Error(`seed: ${r.error.code}`);
    return r.data;
  };
  // Закупка 10 кг риса на склад, приёмщик насчитал 8 — недостача вне допуска, тревога receipt_discrepancy открыта.
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const bought = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: 10 * 4000, totalMismatchReason: null,
    deliveryDate: null, deliveryNote: null, lines: [{ productId: w.products.rice, qty: 10, unit: null, pricePerUnit: 4000, priceConfirmed: true }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: new Date().toISOString() }));
  const sheet = must(await getBlindSheet(w.ctx.warehouse, { documentId: bought.documentId }));
  must(await confirmReceipt(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId: bought.documentId, photoIds: [],
    clientCreatedAt: new Date().toISOString(), lines: [{ lineId: sheet.lines[0].lineId, productId: sheet.lines[0].productId, qty: 8 }] }));
  seed = { purchaseId: bought.documentId, warehouseId: w.loc.warehouse, productId: w.products.rice, admin: w.ctx.admin };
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

const visibleText = (page: Page, text: string) => page.getByText(text, { exact: true }).filter({ visible: true }).first();

/** Причина у строки вне допуска (R31.1): без неё решение по расхождению не принимается. Ставится командой домена, как на экране документа. */
async function setShortWeightReason() {
  const { getDb } = await import('../src/db/client');
  const { discrepancies } = await import('../src/db/schema');
  const { setDiscrepancyReasons } = await import('../src/domain/receiving');
  const { and, eq } = await import('drizzle-orm');
  const [d] = await getDb().select({ id: discrepancies.id }).from(discrepancies)
    .where(and(eq(discrepancies.incomingDocumentId, seed.purchaseId), eq(discrepancies.status, 'open')));
  const r = await setDiscrepancyReasons(seed.admin, { discrepancyId: d.id, lines: [{ productId: seed.productId, reasonCode: 'short_weight' }] });
  if (!r.ok) throw new Error(`seed: ${r.error.code}`);
}

test('панель: без причины у строки вне допуска кнопка карточки объясняет, что сделать, тревога остаётся', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/a?preset=today');
  const card = page.getByRole('article', { name: 'Расхождение при приёмке' });
  await expect(card).toHaveCount(1);
  await card.getByRole('button', { name: 'Претензия поставщику' }).click();
  await expect(card.getByRole('alert')).toHaveText(RCV.err.reasonsMissing);
  await expect(card).toHaveCount(1);
  // Причины выбирают на экране документа — ссылка на него есть в карточке.
  await expect(card.locator(`a[href="/doc/${seed.purchaseId}"]`)).toBeVisible();
});

test('панель: тревога в «Ждут вашего решения» решается кнопкой в карточке — 0 экранов', async ({ page }) => {
  await setShortWeightReason();
  await signIn(page, 'admin');
  await page.goto('/a?preset=today');
  await expect(page.getByRole('heading', { name: BOARD.pending.title })).toBeVisible();
  const card = page.getByRole('article', { name: 'Расхождение при приёмке' });
  await expect(card).toHaveCount(1);
  await card.getByRole('button', { name: 'Претензия поставщику' }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByText(BOARD.pending.empty)).toBeVisible();
  await expect(page).toHaveURL(/\/a\?preset=today$/);
});

test('плитка «Принято товара» (на «Всех показателях») открывает отчёт «Приёмки» с периодом панели', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/a/indicators?preset=today');
  const tile = page.getByTestId('tile-received');
  await expect(tile).toContainText('приёмок: 1');
  await tile.click();
  await expect(page).toHaveURL(/\/a\/reports\/receipts\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get('period_from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(url.searchParams.get('period_to')).toBe(url.searchParams.get('period_from'));
  await expect(page.getByTestId('table-receipts')).toBeVisible();
  await expandRows(page.getByTestId('table-receipts'));
  await expect(visibleText(page, 'Склад')).toBeVisible();
});

test('«Показать в журнале» из документа: журнал этой точки за ±15 минут со строкой документа', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto(`/doc/${seed.purchaseId}`);
  await page.getByRole('link', { name: DASH.showInJournal }).click();
  await expect(page).toHaveURL(/\/a\/journal\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get('location')).toBe(seed.warehouseId);
  const from = Date.parse(url.searchParams.get('interval_from') ?? '');
  const to = Date.parse(url.searchParams.get('interval_to') ?? '');
  expect(to - from).toBe(JOURNAL_WINDOW);
  await expect(page.getByTestId('table-journal')).toBeVisible();
  await expandRows(page.getByTestId('table-journal'));
  await expect(visibleText(page, 'Рис')).toBeVisible();
});

test('D08: админ на /history попадает в журнал, сотрудник остаётся в «Истории»', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/history');
  await expect(page).toHaveURL(/\/a\/journal$/);
  await signIn(page, 'warehouse');
  await page.goto('/history');
  await expect(page).toHaveURL(/\/history$/);
});

test('телефон: «Все показатели» с данными не шире экрана', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'ширина экрана проверяется на телефоне');
  await signIn(page, 'admin');
  await page.goto('/a/indicators?preset=today');
  await expect(page.getByRole('heading', { name: DASH.chart.title })).toBeVisible();
  // Ширина экрана телефона, а не window.innerWidth: мобильный Chrome раздвигает под широкую страницу и сам вьюпорт.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('пустой период: плитки «0», таблицы «Данных за период нет» (история 87)', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/a/indicators?from=2020-01-01&to=2020-01-01');
  await expect(page.getByTestId('tile-received')).toContainText('приёмок: 0');
  for (const id of ['priceGrowth', 'withoutTask', 'withoutReceipt', 'photoFlagged', 'unsigned', 'byAdmin']) {
    await expect(page.getByTestId(`tile-${id}`).locator('span').nth(1), id).toHaveText('0');
  }
  await expect(page.getByText(DASH.empty, { exact: true })).toHaveCount(2);
});
