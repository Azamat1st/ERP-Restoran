import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';

// Таск 03: экран документа с метками и «Историей», слепой вид, фото через /api/files и /api/photos,
// путь «Спросить → объяснение» (/notifications → /a/alerts). Данные кладутся командами домена прямо в erp_e2e:
// бизнес-экранов, создающих документы, ещё нет.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });

const MINUTE = 60_000;
const QUESTION = 'Почему дороже прошлой закупки?';
const EXPLANATION = 'Поставщик поднял цену с понедельника';
const REVISE_REASON = 'Опечатка в количестве';
let password = '';
let seed: { purchaseId: string; transferId: string; photoId: string };

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { withTx } = await import('../src/domain/platform');
  const { createDocument, reviseDocument } = await import('../src/domain/ledger');
  const { act, raise, registerAlertType } = await import('../src/domain/alerts');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const now = Date.now();
  const photoId = await fakePhoto(w.ctx.purchaser);
  // D03: телефон спешит на 10 мин и отправил закупку через 40 мин после «Сохранить».
  const purchase = await withTx((tx) => createDocument(tx, w.ctx.purchaser, {
    type: 'purchase', kind: 'self', status: 'in_transit', locationId: w.loc.warehouse, toLocationId: w.loc.warehouse,
    supplierId: w.suppliers.dairy, invoiceNumber: 'A-1', receiptTotal: 41_500_00, idempotencyKey: randomUUID(),
    clientCreatedAt: new Date(now - 30 * MINUTE).toISOString(), clientSentAt: new Date(now + 10 * MINUTE).toISOString(),
    photos: [{ fileId: photoId, role: 'receipt' }],
    lines: [{ productId: w.products.rice, qty: 41.5, pricePerUnit: 1_000_00 }],
  }));
  await withTx((tx) => reviseDocument(tx, w.ctx.purchaser, { documentId: purchase.id, reason: REVISE_REASON,
    lines: [{ productId: w.products.rice, qty: 40, pricePerUnit: 1_000_00 }], patch: { invoiceNumber: 'A-2' } }));
  const transfer = await withTx((tx) => createDocument(tx, w.ctx.warehouse, {
    type: 'transfer', kind: 'by_request', status: 'in_transit', locationId: w.loc.warehouse, fromLocationId: w.loc.warehouse,
    toLocationId: w.loc.rest1, idempotencyKey: randomUUID(), lines: [{ productId: w.products.rice, qty: 3 }],
  }));
  // Вид регистрирует владелец (таск 05); здесь — только чтобы поднять тревогу и спросить закупщика.
  registerAlertType({ type: 'price_growth', actions: [
    { id: 'accepted', labelKey: 'alerts.action.accepted' },
    { id: 'ask_purchaser', labelKey: 'alerts.action.ask_purchaser', isAsk: true, needsComment: true },
  ] });
  const asked = await withTx((tx) => raise(tx, { type: 'price_growth', dedupeKey: `e2e:${purchase.id}`, at: new Date(now - 2 * MINUTE),
    locationId: w.loc.warehouse, documentId: purchase.id, productId: w.products.rice, responsibleUserId: w.ctx.purchaser.actor.userId, data: {} }));
  await withTx((tx) => raise(tx, { type: 'price_growth', dedupeKey: `e2e:later:${purchase.id}`, at: new Date(now - MINUTE),
    locationId: w.loc.warehouse, documentId: purchase.id, productId: w.products.milk, responsibleUserId: w.ctx.purchaser.actor.userId, data: {} }));
  const ask = await act(w.ctx.admin, { alertId: asked.alertId, actionId: 'ask_purchaser', comment: QUESTION });
  if (!ask.ok) throw new Error(`seed: ask failed ${ask.error.code}`);
  seed = { purchaseId: purchase.id, transferId: transfer.id, photoId };
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

async function signIn(page: Page, login: string) {
  await page.goto('/login');
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

test('документ: метки D03, «исправлено», фото через /api/files, вкладка «История»', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto(`/doc/${seed.purchaseId}`);
  await expect(page.getByRole('heading', { name: 'Закупка № 1' })).toBeVisible();
  await expect(page.getByText('время телефона сбито на +10 мин')).toBeVisible();
  await expect(page.getByText(/^записано без сети в \d\d\.\d\d \d\d:\d\d, получено в \d\d\.\d\d \d\d:\d\d$/)).toBeVisible();
  await expect(page.getByText('исправлено', { exact: true })).toBeVisible();
  await expect(page.getByText('40 кг')).toBeVisible();
  const photo = await page.request.get(`/api/files/${seed.photoId}`);
  expect(photo.status()).toBe(200);
  expect(photo.headers()['cache-control']).toContain('private');

  await page.getByRole('link', { name: 'История' }).click();
  await expect(page.getByRole('heading', { name: 'Версия 2' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Версия 1' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Версия 2' })).toContainText(REVISE_REASON);
  await expect(page.getByRole('article', { name: 'Версия 2' }).getByText('Накладная: A-1 → A-2')).toBeVisible();
  await expect(page.getByText('41,5 кг')).toBeVisible();
  await expect(page.getByText('Исправлен', { exact: true })).toBeVisible();
});

test('получатель до приёмки видит документ вслепую; чужая точка — «Нет доступа» и 403 на фото', async ({ page, browser }) => {
  await signIn(page, 'rest1');
  await page.goto(`/doc/${seed.transferId}`);
  await expect(page.getByText('Количества скрыты до приёмки')).toBeVisible();
  await expect(page.getByText('Рис')).toBeVisible();
  await expect(page.getByText('3 кг')).toHaveCount(0);

  const other = await browser.newPage();
  await signIn(other, 'rest2');
  await other.goto(`/doc/${seed.transferId}`);
  await expect(other.getByRole('heading', { name: 'Нет доступа' })).toBeVisible();
  expect((await other.request.get(`/api/files/${seed.photoId}`)).status()).toBe(403);
  await other.close();
});

test('POST /api/photos: JPEG по первым байтам, повтор ключа — тот же файл, не картинка — 422, чужой Origin — 403', async ({ page, baseURL }) => {
  await signIn(page, 'warehouse');
  const key = randomUUID();
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 64 }, (_, i) => i), 0xff, 0xd9]);
  const send = (bytes: Buffer, idempotencyKey: string, origin = baseURL!) => page.request.post('/api/photos', {
    headers: { origin },
    multipart: {
      file: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: bytes },
      meta: JSON.stringify({ idempotencyKey, purpose: 'damage', exifTakenAt: null, fileModifiedAt: new Date().toISOString() }),
    },
  });
  const first = await send(jpeg, key);
  expect(first.status()).toBe(200);
  const stored = await first.json();
  expect(stored).toMatchObject({ ok: true, data: { takenAtSource: 'file' } });
  const again = await (await send(jpeg, key)).json();
  expect(again.data.fileId).toBe(stored.data.fileId);
  expect((await page.request.get(`/api/files/${stored.data.fileId}`)).status()).toBe(200);
  const notImage = await send(Buffer.from('просто текст'), randomUUID());
  expect(notImage.status()).toBe(422);
  expect((await send(jpeg, randomUUID(), 'https://evil.example')).status()).toBe(403);
});

test('«Спросить → объяснение»: закупщик отвечает из /notifications, админ видит объяснение в /a/alerts', async ({ page, browser }) => {
  await signIn(page, 'purchaser');
  await page.goto('/notifications');
  await expect(page.getByText('Вас спросили по тревоге')).toBeVisible();
  await expect(page.getByText(`Рост цены · ${QUESTION}`)).toBeVisible();
  const card = page.getByRole('article', { name: 'Рост цены' });
  await card.getByLabel('Объяснение').fill(EXPLANATION);
  await card.getByRole('button', { name: 'Отправить объяснение' }).click();
  // Нерешённые тревоги ответственного остаются в списке (история 44); поле «Объяснение» — только пока спрашивают.
  await expect(page.getByLabel('Объяснение')).toHaveCount(0);
  await expect(page.getByText(EXPLANATION)).toBeVisible();

  const admin = await browser.newPage();
  await signIn(admin, 'admin');
  await admin.goto('/notifications');
  await expect(admin.getByText('Получено объяснение')).toBeVisible();
  await admin.getByRole('link', { name: /Получено объяснение/ }).click();
  await expect(admin).toHaveURL(/\/a\/alerts/);
  const cards = admin.getByRole('article', { name: 'Рост цены' });
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText(EXPLANATION);
  await expect(cards.first()).toContainText('Рис');
  await expect(cards.last()).toContainText('Молоко');
  await expect(cards.first().getByRole('link', { name: 'Закупка № 1' })).toBeVisible();
  await admin.close();
});
