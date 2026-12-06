import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 20 (M-49 – M-52): заявка → гл. бухгалтер → (учредитель) → бухгалтер по ИП «отправлено в банк» → календарь на 14 дней, «К оплате» на /ip.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

let password = '';
let ip1Name = '';
let supplierName = '';
const isoDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const dueSmall = isoDay(3);
const dueBig = isoDay(5);

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { createPaymentRequest } = await import('../src/domain/payables');
  const { MONEY_WORLD_LEGAL_ENTITY_IDS } = await import('../src/testkit');
  const { randomUUID } = await import('node:crypto');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  ip1Name = '[демо] ИП-1';
  const r = await createPaymentRequest(w.ctx.rest1, { idempotencyKey: randomUUID(), payeeName: 'ООО Мука Большая', amount: 50_000_000, legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1,
    locationId: w.loc.rest1, purpose: 'Большая партия муки', dueDate: dueBig });
  if (!r.ok) throw new Error(`seed: ${r.error.code}`);
  // неоплаченная накладная закупщика: закупка «Долг» (закупщик видит только свои накладные)
  const { submitPurchase } = await import('../src/domain/purchasing');
  const { fakePhoto } = await import('../src/testkit');
  supplierName = 'Мясной двор';
  const p = await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1, invoiceNumber: null,
    noReceipt: false, receiptTotal: 150_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'debt', legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1,
    lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: 150_000, priceConfirmed: true }], photos: [{ fileId: await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' }), role: 'receipt' }],
    clientCreatedAt: w.ctx.purchaser.now.toISOString() });
  if (!p.ok) throw new Error(`seed purchase: ${p.error.code}`);
});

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

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('закупщик создаёт заявку; гл. бухгалтер утверждает до порога одним шагом', async ({ page }) => {
  await signIn(page, 'purchaser', password);
  await page.goto('/p/requests');
  const form = page.getByTestId('request-form');
  await form.getByLabel('Кому платим (если не из списка)').fill('ООО Мясо');
  await form.getByLabel('Сумма').fill('5000');
  await form.getByLabel('ИП, с которого платим').selectOption({ label: ip1Name });
  await form.getByLabel('За что').fill('За мясо');
  await form.getByRole('button', { name: 'Ещё' }).click();
  await form.getByLabel('Срок оплаты').fill(dueSmall);
  await form.getByRole('button', { name: 'Отправить заявку' }).click();
  await expect(page.getByTestId('request-list')).toContainText('ООО Мясо', { timeout: 30_000 });

  await signIn(page, 'chief', password);
  await page.goto('/a/money/requests');
  const small = page.locator('[data-testid^="request-"][data-status="submitted"]', { hasText: 'ООО Мясо' });
  await small.getByRole('button', { name: 'Утвердить' }).click();
  await expect(page.locator('[data-status="approved"]', { hasText: 'ООО Мясо' })).toBeVisible({ timeout: 30_000 });
});

test('закупщик выбирает неоплаченную накладную поставщика: сумма подставилась, снимок приложен; гл. бухгалтер видит накладную и ссылку на счёт', async ({ page }) => {
  await signIn(page, 'purchaser', password);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/p/requests');
  const form = page.getByTestId('request-form');
  await form.getByLabel('Поставщик (если есть)').selectOption({ label: supplierName });
  await form.getByLabel('ИП, с которого платим').selectOption({ label: ip1Name });
  await form.getByTestId('request-invoices').getByLabel(/Накладная без номера/).check();
  await expect(form.getByLabel('Сумма')).toHaveValue('1500');
  await form.getByRole('button', { name: 'Ещё' }).click();
  await form.getByLabel('Статья расхода').selectOption({ index: 1 });
  await form.getByLabel('За что').fill('За рис по накладной');
  await form.getByLabel('Срок оплаты').fill(dueSmall);
  await form.locator('input[type="file"]').first().setInputFiles({ name: 'schet.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await expect(page.getByText('Переснять')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), 'форма на 360 px').toBe(false);
  await form.getByRole('button', { name: 'Отправить заявку' }).click();
  const mine = page.locator('[data-testid^="request-ЗП"]', { hasText: 'За рис по накладной' });
  await expect(mine).toBeVisible({ timeout: 30_000 });
  await expect(mine.getByTestId(/request-allocations/)).toContainText('Накладная без номера');

  await signIn(page, 'chief', password);
  await page.goto('/a/money/requests');
  const card = page.locator('[data-testid^="request-ЗП"]', { hasText: 'За рис по накладной' });
  await expect(card.getByRole('link', { name: 'Счёт / накладная' })).toBeVisible();
  await expect(card.getByTestId(/request-allocations/)).toContainText('Накладная без номера');
});

test('выше порога: гл. бухгалтер проверяет, учредитель утверждает', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto('/a/money/requests');
  const big = () => page.locator('[data-testid^="request-"][data-status]', { hasText: 'ООО Мука Большая' });
  await big().getByRole('button', { name: 'Утвердить' }).click();
  await expect(big()).toHaveAttribute('data-status', 'checked', { timeout: 30_000 });
  await expect(big().getByRole('button', { name: 'Утвердить' })).toHaveCount(0); // второй шаг — не гл. бухгалтера

  await signIn(page, 'admin', password);
  await page.goto('/a/money/requests');
  await big().getByRole('button', { name: 'Утвердить' }).click();
  await expect(big()).toHaveAttribute('data-status', 'approved', { timeout: 30_000 });
});

test('бухгалтер по ИП видит утверждённые и отмечает «отправлено в банк»; главная показывает «К оплате: N»', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.goto('/ip');
  await expect(page.getByText('К оплате')).toBeVisible();
  await expect(page.getByText('К оплате')).toHaveCount(1); // одна карточка, не вторая
  await page.goto('/ip/requests');
  await expect(page.locator('[data-status="approved"]')).toHaveCount(2);
  await page.locator('[data-status="approved"]', { hasText: 'ООО Мясо' }).getByRole('button', { name: 'Отправлено в банк' }).click();
  await expect(page.locator('[data-status="sent"]', { hasText: 'ООО Мясо' })).toBeVisible({ timeout: 30_000 });
});

test('бухгалтер другого ИП заявок не видит', async ({ page }) => {
  await signIn(page, 'ipacc2', password);
  await page.goto('/ip/requests');
  await expect(page.getByText('ООО Мука Большая')).toHaveCount(0);
});

test('учредитель видит в календаре на 14 дней утверждённую неоплаченную заявку', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/money/flow?tab=calendar');
  const cal = page.getByTestId('payment-calendar');
  await expect(cal).toBeVisible();
  await expect(page.getByTestId(`calendar-day-${dueBig}`)).toContainText('ООО Мука Большая');
  // «Отправлено в банк» тоже ещё не оплачено — остаётся в календаре
  await expect(page.getByTestId(`calendar-day-${dueSmall}`)).toContainText('ООО Мясо');
});

test('экраны заявок не шире экрана', async ({ page }) => {
  await signIn(page, 'chief', password);
  for (const path of ['/a/money/requests', '/a/money/flow?tab=calendar']) {
    await page.goto(path);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(wide, path).toBe(false);
  }
});
