import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';

// Таск 14: подотчёт закупщика на собранной версии в окне телефона — выдача → «Получил» → закупка «Подотчёт» → остаток;
// «В подотчёте останется» в форме закупки без сети считается из bootstrap.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => !isMobile, 'телефонное окно (офлайн — только phone)');

const ru = (ns: string) => JSON.parse(readFileSync(`messages/ru/${ns}.json`, 'utf8'));
const ADV = ru('advances');
let password = '';
let seed: { rice: string; market: string; rest1: string };

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { listLocations, listProducts, listSuppliers } = await import('../src/domain/catalog');
  const { submitPurchase } = await import('../src/domain/purchasing');
  const { postOpeningBalance } = await import('../src/domain/money');
  const { issueAdvance } = await import('../src/domain/payables');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const must = <T,>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T => { if (!r.ok) throw new Error(r.error.code); return r.data; };
  // Прошлая цена риса у продавца рынка — 40 ₽ (её подставит форма, в том числе из кэша без сети).
  const photo = await fakePhoto(w.ctx.purchaser2);
  must(await submitPurchase(w.ctx.purchaser2, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller, toLocationId: w.loc.rest1,
    invoiceNumber: null, noReceipt: false, receiptTotal: 4000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
    lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: 4000 }], photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: new Date().toISOString() }));
  const name = <T extends { id: string; name: string }>(list: T[], id: string) => list.find((x) => x.id === id)!.name;
  seed = { rice: name(must(await listProducts(w.ctx.admin, {})), w.products.rice), market: name(must(await listSuppliers(w.ctx.admin, {})), w.suppliers.marketSeller),
    rest1: name(must(await listLocations(w.ctx.admin, {})), w.loc.rest1) };
  // Выдача — гл. бухгалтер из главной кассы, 5 000 ₽ (в копейках).
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: 50_000_000 }));
  must(await issueAdvance(w.ctx.chief, { idempotencyKey: randomUUID(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 500_000, source: 'main_cash' }));
});

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Логин').fill('purchaser');
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

async function cameraShot(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    canvas.getContext('2d')!.fillRect(0, 0, 64, 64);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

async function fillRice(page: Page, qty: string) {
  await page.getByRole('searchbox', { name: 'Найти поставщика' }).fill(seed.market);
  await page.getByRole('button', { name: seed.market, exact: true }).first().click();
  await page.getByLabel('Куда').selectOption({ label: seed.rest1 });
  await page.getByRole('searchbox', { name: 'Найти товар' }).fill(seed.rice);
  await page.getByRole('button', { name: seed.rice, exact: true }).first().click();
  await page.locator('input[name="qty-0"]').fill(qty);
  await page.locator('input[name="receiptTotal"]').fill(String(Number(qty) * 40));
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'chek.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await expect(page.getByText(ru('files').capture.retake)).toBeVisible();
}

/** Сумма на экране: пробелы (в том числе неразрывные) в числе не важны. */
const hasAmount = (digits: string) => new RegExp(digits.split('').join('\\s?'));

test('выдача → «Получил» → закупка «Подотчёт» → «В подотчёте» уменьшилось', async ({ page }) => {
  await signIn(page);
  await page.goto('/p/advance');
  await expect(page.getByTestId('advance-await')).toBeVisible();
  await page.getByTestId('advance-receive').click();
  await expect(page.getByTestId('advance-balance')).toContainText(hasAmount('5000'));

  await page.goto('/p/purchase?kind=self');
  await fillRice(page, '2');
  await expect(page.getByTestId('pay-advance')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('advance-left')).toContainText(hasAmount('4920'));
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Сохранено: Закупка №/ })).toBeVisible({ timeout: 30_000 });

  await page.goto('/p/advance');
  await expect(page.getByTestId('advance-balance')).toContainText(hasAmount('4920'));
  // Таск 11: остаток — туда, откуда выдали (главная касса, R34); «Закупки по выдаче» → журнал со скрытым фильтром (R33); строка в карточке (R32).
  await expect(page.getByTestId('advance-return-to')).toHaveText(ADV.ui.returnTo.main);
  await expect(page.getByTestId('advance-purchases')).toContainText(ADV.ui.purchasesCount.one.replace('{count}', '1'));
  await page.getByTestId('advance-purchases').getByRole('link').click();
  await expect(page).toHaveURL(/\/p\/purchases\?advance=/);
  const docLinks = page.locator('a[href^="/doc/"]:visible');
  await expect(docLinks).toHaveCount(1);
  await docLinks.click();
  await expect(page.getByTestId('purchase-advance')).toContainText(ADV.ui.paidFrom.split('{date}')[0].trim());
  await page.goto('/p');
  await expect(page.getByTestId('advance-card')).toContainText(ADV.ui.homeCard);
  await expect(page.getByTestId('advance-card')).toContainText(hasAmount('4920'));
});

test('без сети «В подотчёте останется» в форме закупки считается из bootstrap', async ({ page, context }) => {
  await signIn(page);
  await page.goto('/p');
  await expect.poll(() => page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    return navigator.serviceWorker.controller !== null && (await caches.match('/p/purchase')) !== undefined;
  }), { timeout: 30_000 }).toBe(true);
  await page.goto('/p/purchase?kind=self'); // онлайн: форма кладёт справочник с подотчётом в bootstrap
  await expect(page.getByTestId('payment-section')).toBeVisible();
  await context.setOffline(true);
  await fillRice(page, '3'); // 120 ₽ при остатке 4 920 ₽
  await expect(page.getByTestId('advance-left')).toContainText(hasAmount('4800'));
  await expect(page.getByTestId('advance-left')).toContainText(ADV.pay.left.split(':')[0]);
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});
