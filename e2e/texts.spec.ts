import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, signIn } from './support/ui';

// Таск 33: тексты одним проходом. U-33 — на документе, тревоге и журнале нет кодов `count`, `kg`, `spoiled` и ISO-дат;
// U-12 (вторая половина) — поиск на «Разделах»: «долг» находит «Долги поставщикам», первые буквы — точку.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const NAV = msg('ru', 'nav');
const MINUTE = 60_000;
let password = '';
let purchaseId = '';

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { withTx } = await import('../src/domain/platform');
  const { createDocument } = await import('../src/domain/ledger');
  const { raise, registerAlertType } = await import('../src/domain/alerts');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const now = Date.now();
  const photoId = await fakePhoto(w.ctx.purchaser);
  const purchase = await withTx((tx) => createDocument(tx, w.ctx.purchaser, {
    type: 'purchase', kind: 'self', status: 'in_transit', locationId: w.loc.warehouse, toLocationId: w.loc.warehouse,
    supplierId: w.suppliers.dairy, invoiceNumber: 'T-1', receiptTotal: 41_500_00, idempotencyKey: randomUUID(),
    clientCreatedAt: new Date(now - 30 * MINUTE).toISOString(), clientSentAt: new Date(now + 10 * MINUTE).toISOString(),
    photos: [{ fileId: photoId, role: 'receipt' }],
    lines: [{ productId: w.products.rice, qty: 41.5, pricePerUnit: 1_000_00 }],
  }));
  purchaseId = purchase.id;
  if (!alertTypeDef('price_growth')) registerAlertType({ type: 'price_growth', actions: [{ id: 'accepted', labelKey: 'alerts.action.accepted' }] });
  await withTx((tx) => raise(tx, { type: 'price_growth', dedupeKey: `e2e:texts:${purchase.id}`, at: new Date(now - MINUTE),
    locationId: w.loc.warehouse, documentId: purchase.id, productId: w.products.rice, responsibleUserId: w.ctx.purchaser.actor.userId, data: {} }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

/** Видимый текст страницы без служебных кодов: сырые значения списков и ISO-даты — жаргон (U-33). */
async function expectHumanText(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  const text = await page.locator('body').innerText();
  expect(text, path).not.toMatch(/\b(count|kg|spoiled|pcs|invoice)\b/);
  expect(text, path).not.toMatch(/\d{4}-\d{2}-\d{2}/);
}

test('U-33: документ, тревоги и журнал — без `count`, `kg`, `spoiled` и ISO-дат', async ({ page }) => {
  await signIn(page, 'admin', password);
  await expectHumanText(page, `/doc/${purchaseId}`);
  await expectHumanText(page, '/a/alerts');
  await expectHumanText(page, '/a/journal');
});

test('U-12: «Разделы» ищут раздел по слову и точку по первым буквам; пустой поиск возвращает всё', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/sections');
  const search = page.getByTestId('sections-search');
  await search.fill('долг');
  const sections = page.getByTestId('sections');
  await expect(sections.getByTestId('sections-tabs').getByText('Долги поставщикам')).toBeVisible();
  await expect(sections.getByTestId('section-net_overview')).toHaveCount(0);
  await search.fill('ДОЛГ ');
  await expect(sections.getByTestId('sections-tabs').getByText('Долги поставщикам')).toBeVisible();
  await search.fill('ресторан 1');
  await expect(page.getByTestId('sections-places').getByRole('button', { name: /Ресторан 1/ })).toBeVisible();
  await search.fill('яяя');
  await expect(sections.getByText(NAV.sectionsPage.noMatches)).toBeVisible();
  await search.fill('');
  await expect(sections.getByTestId('section-net_overview')).toBeVisible();
});
