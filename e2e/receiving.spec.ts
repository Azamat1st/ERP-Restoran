import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { openHelp } from './support/ui';
import { resetE2eDb } from './support/db';

// Таск 07: §18 № 5 (заказ → слепая приёмка → накладная → цена выше заказа → тревога) и начало № 2 (закупка → слепая приёмка
// на складе с расхождением → тревога → решение админа); «Ждут приёмки» с таймером, черновик листа, «Нет доступа» закупщику,
// кнопки receipt_discrepancy / not_received / unplanned_delivery на /a/alerts, «Объяснение» на /l, «Написать админу» на /l.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const DAY = 86_400_000;
const ru = (ns: string) => JSON.parse(readFileSync(`messages/ru/${ns}.json`, 'utf8'));
const UI = ru('receiving').ui;
const REASON = ru('receiving').reason as Record<string, string>;
const ALERT = ru('alerts');
const DRAFT = ru('common').draft;
const CAPTURE = ru('files').capture as Record<string, string>;
const NO_ACCESS = ru('common').noAccess.title as string;
const ADMIN_SEND = ru('feedback').button as string;
const ACCEPT_COMMENT = 'Привезли утром, приняли без системы';
const EXPLANATION = 'Поставщик привёз без звонка, товар нужен кухне';
let password = '';
/** Виды, которые поднимает подготовка данных в процессе Playwright: закупки, приход без заказа, проверка сроков. */
const SEED_ALERT_TYPES = ['price_growth', 'receipt_total_mismatch', 'purchase_duplicate', 'unplanned_delivery', 'not_received'] as const;
let seed: { orderId: string; orderNumber: number; selfId: string; selfNumber: number; staleNumber: number; purchaserId: string };

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { withTx } = await import('../src/domain/platform');
  const { submitPurchase } = await import('../src/domain/purchasing');
  const { receiveUnplanned, runOverdueCheck } = await import('../src/domain/receiving');
  const { registerAlertType } = await import('../src/domain/alerts');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  // Сервер регистрирует виды сам (initDomain); здесь — только чтобы raise в этом процессе знал вид. Полный initDomain() тут нельзя:
  // журнал и закупка в том же воркере уже зарегистрировали часть видов вручную, и строгий реестр отказал бы повтору.
  for (const type of SEED_ALERT_TYPES) if (!alertTypeDef(type)) registerAlertType({ type, actions: [] });
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  // «Вина закупщика» пишет его долг (M-47) и требует карточку зарплаты: даём закупщику карточку, утверждения теста не меняются.
  const { getDb } = await import('../src/db/client');
  const { employees } = await import('../src/db/schema');
  await getDb().insert(employees).values({ fullName: 'Закупщик', position: 'Закупщик', employment: 'unofficial', status: 'active', userId: w.ctx.purchaser.actor.userId,
    createdByUserId: w.ctx.admin.actor.userId, createdAt: w.ctx.admin.now });
  const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T => {
    if (!r.ok) throw new Error(`seed: ${r.error.code}`);
    return r.data;
  };
  const self = async (to: string, productId: string, qty: number, pricePerUnit: number, ctx = w.ctx.purchaser) => {
    const photo = await fakePhoto(ctx, { purpose: 'receipt' });
    return must(await submitPurchase(ctx, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
      toLocationId: to, invoiceNumber: null, noReceipt: false, receiptTotal: Math.round(qty * pricePerUnit), totalMismatchReason: null,
      deliveryDate: null, deliveryNote: null, lines: [{ productId, qty, pricePerUnit, unit: null, priceConfirmed: true }],
      photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: ctx.now.toISOString() }));
  };
  // «Купил сам» в ресторан 1 двое суток назад — к сейчас просрочен (not_received). clock.set в e2e недоступен — время несёт ctx.
  const stale = await self(w.loc.rest1, w.products.milk, 5, 1000, { ...w.ctx.purchaser, now: new Date(Date.now() - 2 * DAY) });
  const order = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'supplier_order', supplierId: w.suppliers.dairy,
    toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null,
    deliveryDate: new Date(Date.now() + DAY).toISOString().slice(0, 10), deliveryNote: null,
    lines: [{ productId: w.products.milk, qty: 20, pricePerUnit: 1000 }], photos: [], clientCreatedAt: new Date().toISOString() }));
  const bought = await self(w.loc.warehouse, w.products.rice, 50, 4000);
  must(await receiveUnplanned(w.ctx.warehouse, { idempotencyKey: randomUUID(), supplierId: w.suppliers.dairy,
    lines: [{ lineId: null, productId: w.products.water, qty: 6 }], photoIds: [], clientCreatedAt: new Date().toISOString() }));
  await withTx((tx) => runOverdueCheck(tx, { now: new Date() }));
  seed = { orderId: order.documentId, orderNumber: order.number, selfId: bought.documentId, selfNumber: bought.number, staleNumber: stale.number,
    purchaserId: w.ctx.purchaser.actor.userId };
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

/** Ответ server action на /a/alerts — действие тревоги дошло до сервера. */
const actionDone = (page: Page) => page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/a/alerts') && r.ok());
const card = (page: Page, type: string) => page.getByRole('article', { name: ALERT.type[type] as string });

test('закупщик открывает /l и /l/receive/… → «Нет доступа»', async ({ page }) => {
  await signIn(page, 'purchaser');
  await page.goto('/l');
  await expect(page.getByRole('heading', { name: NO_ACCESS })).toBeVisible();
  await page.goto(`/l/receive/${seed.orderId}`);
  await expect(page.getByRole('heading', { name: NO_ACCESS })).toBeVisible();
});

test('менеджер ресторана: «Ждут приёмки» с просрочкой и «Написать админу» на главной', async ({ page }) => {
  await signIn(page, 'rest1');
  await page.goto('/l');
  await expect(page.getByTestId('home-card')).toContainText(UI.home.awaiting);
  await expect((await openHelp(page)).getByRole('button', { name: ADMIN_SEND })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/tasks?source=receiving.await');
  const item = page.getByRole('link', { name: new RegExp(`№ ${seed.staleNumber}`) });
  await expect(item).toContainText(/просрочено на \d+ ч/);
  await expect(item).not.toContainText('5 л');
});

test('№ 5: заказ поставщику → слепой лист с черновиком → накладная дороже заказа → тревога «выше заказа»', async ({ page }) => {
  await signIn(page, 'warehouse');
  await page.goto('/l');
  await expect((await openHelp(page)).getByRole('button', { name: ADMIN_SEND })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/tasks?source=receiving.await');
  const item = page.getByRole('link', { name: new RegExp(`№ ${seed.orderNumber}`) });
  await expect(item).toContainText(/осталось \d+ (ч|мин)/);
  await expect(item).toContainText(UI.home.stage.count);
  await item.click();
  await page.locator('input[name="qty-0"]').fill('20');
  // История 49: закрыл посреди подсчёта — при возврате лист заполнен как был.
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('erp:draft:/l/receive#')))).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: DRAFT.restore }).click();
  await expect(page.locator('input[name="qty-0"]')).toHaveValue('20');
  await page.getByRole('button', { name: UI.sheet.confirm }).click();

  await expect(page.getByRole('heading', { name: UI.invoice.title })).toBeVisible();
  await page.locator('input[name="invoiceNumber"]').fill('N-77');
  const uploaded = page.waitForResponse((r) => r.url().includes('/api/photos') && r.status() === 200);
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'nakladnaya.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await uploaded;
  await expect(page.getByText(CAPTURE.retake)).toBeVisible();
  await page.locator('input[name="invoice-qty-0"]').fill('20');
  await page.locator('input[name="invoice-price-0"]').fill('12');
  await page.locator('input[name="invoiceTotal"]').fill('240');
  await page.getByRole('button', { name: UI.invoice.submit }).click();
  await expect(page.getByRole('status').filter({ hasText: UI.result.match })).toBeVisible();
  await expect(page.locator('[data-tone="ok"]')).toHaveCount(1);

  await signIn(page, 'admin');
  await page.goto('/a/alerts');
  const growth = card(page, 'price_growth').filter({ hasText: ru('receiving').alert.field.aboveOrder });
  await expect(growth).toBeVisible();
  // Логическое поле — «да», а не «true» или «1».
  await expect(growth.locator('dt', { hasText: ru('receiving').alert.field.aboveOrder }).locator('xpath=following-sibling::dd[1]')).toHaveText(ru('ledger').history.yes);
});

test('№ 2: закупка → слепая приёмка на складе с недостачей → тревога → «Вина закупщика»', async ({ page }) => {
  await signIn(page, 'warehouse');
  await page.goto(`/l/receive/${seed.selfId}`);
  await expect(page.getByText(UI.sheet.hint)).toBeVisible();
  await expect(page.locator('main')).not.toContainText('50');
  await page.locator('input[name="qty-0"]').fill('45');
  await page.getByRole('button', { name: UI.sheet.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: UI.result.discrepancy })).toBeVisible();
  await expect(page.locator('[data-tone="bad"]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: UI.result.recount })).toBeVisible();
  // D06: до пересчёта — только «расходится — пересчитайте», без «ожидалось», разницы и денег (§9).
  await expect(page.locator('[data-tone="bad"]')).toContainText(UI.table.recountHint);
  await expect(page.locator('main')).not.toContainText('50');
  await expect(page.locator('main')).not.toContainText(UI.table.expected);
  await expect(page.locator('main')).not.toContainText(UI.table.value);

  // R31.1: учредителю маска окна пересчёта не действует — сначала причина на карточке документа, потом решение.
  await signIn(page, 'admin');
  await page.goto(`/doc/${seed.selfId}`);
  await page.getByRole('button', { name: REASON.short_weight }).click();
  await page.getByRole('button', { name: UI.reasons.save }).click();
  await expect(page.getByText(UI.reasons.saved)).toBeVisible();
  await page.goto('/a/alerts');
  const discrepancy = card(page, 'receipt_discrepancy');
  await expect(discrepancy.getByRole('button', { name: ALERT.action.supplier_claim })).toBeVisible();
  await expect(discrepancy.getByRole('button', { name: ALERT.action.write_off })).toBeVisible();
  await expect(discrepancy.getByRole('button', { name: ALERT.action.accept_surplus })).toHaveCount(0);
  await discrepancy.getByRole('button', { name: ALERT.action.purchaser_fault }).first().click();
  // «По умолчанию автор»: выбран ответственный — закупщик, автор закупки.
  await expect(discrepancy.locator('select')).toHaveValue(seed.purchaserId);
  const resolved = actionDone(page);
  await discrepancy.getByRole('button', { name: ALERT.action.purchaser_fault }).last().click();
  await resolved;
  await page.goto('/a/alerts?status=resolved');
  await expect(card(page, 'receipt_discrepancy')).toContainText(ALERT.action.purchaser_fault);
});

const STATUS = ru('common').docStatus as Record<string, string>;
const DOC = UI.doc as Record<string, string>;

test('история 31: закупщик видит, чего и сколько не хватило; номер в «Мои закупки» открывает документ', async ({ page }) => {
  await signIn(page, 'purchaser');
  await page.goto('/p/purchases');
  await page.getByRole('link', { name: `№ ${seed.selfNumber}` }).first().click();
  await page.waitForURL(`**/doc/${seed.selfId}`);
  const block = page.getByRole('region', { name: DOC.comparison });
  await expect(block).toContainText(UI.table.expected);
  await expect(block).toContainText('50');
  await expect(block).toContainText('45');
  await expect(block.locator('[data-tone="bad"]')).toContainText('5');
  await expect(page.getByRole('link', { name: DOC.correctPurchase })).toHaveCount(0);
});

test('история 37: админ исправляет принятую закупку с причиной — сверка и статус пересчитаны, прежняя версия в истории', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto(`/doc/${seed.selfId}`);
  await page.getByRole('link', { name: DOC.correctPurchase }).click();
  await page.waitForURL(`**/doc/${seed.selfId}/correct`);
  await page.locator('input[name="qty-0"]').fill('45');
  await page.getByRole('button', { name: DOC.save }).click();
  await expect(page.getByText(ru('errors').field.required as string)).toBeVisible();
  await page.locator('textarea[name="reason"]').fill('На рынке недовесили, чек на 45 кг');
  await page.getByRole('button', { name: DOC.save }).click();
  await page.waitForURL(`**/doc/${seed.selfId}`);
  await expect(page.getByText(STATUS.received, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: DOC.comparison }).locator('[data-tone="ok"]')).toHaveCount(1);
  await page.goto(`/doc/${seed.selfId}?tab=history`);
  await expect(page.getByRole('article', { name: ru('ledger').history.revision.replace('{revision}', '1') })).toContainText('50');
  await expect(page.getByRole('article', { name: ru('ledger').history.revision.replace('{revision}', '2') })).toContainText('На рынке недовесили');
});

test('админ исправляет приёмку с причиной — сверка заказа пересчитана', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto(`/doc/${seed.orderId}`);
  await page.getByRole('link', { name: DOC.correctReceipt }).click();
  await page.waitForURL(/\/doc\/[0-9a-f-]+\/correct$/);
  await page.locator('input[name="qty-0"]').fill('1');
  await page.locator('textarea[name="reason"]').fill('Пересчитали бутылки на складе');
  await page.getByRole('button', { name: DOC.save }).click();
  await page.waitForURL(`**/doc/${seed.orderId}`);
  await expect(page.getByText(STATUS.received_with_discrepancy, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: DOC.comparison }).locator('[data-tone="bad"]')).toHaveCount(1);
});

test('кнопки not_received и unplanned_delivery на /a/alerts; «Объяснение» приёмщика на /l', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/a/alerts');
  const late = card(page, 'not_received');
  await late.getByRole('button', { name: ALERT.action.accepted }).first().click();
  await late.locator('textarea').fill(ACCEPT_COMMENT);
  const accepted = actionDone(page);
  await late.getByRole('button', { name: ALERT.action.accepted }).last().click();
  await accepted;
  const unplanned = card(page, 'unplanned_delivery');
  await expect(unplanned.getByRole('button', { name: ALERT.action.accepted })).toBeVisible();
  const askedDone = actionDone(page);
  await unplanned.getByRole('button', { name: ALERT.action.ask }).click();
  await askedDone;
  await page.goto('/a/alerts?status=resolved');
  await expect(card(page, 'not_received')).toContainText(ACCEPT_COMMENT);

  await signIn(page, 'warehouse');
  await page.goto('/tasks');
  const asked = card(page, 'unplanned_delivery');
  await asked.locator('textarea').fill(EXPLANATION);
  await asked.getByRole('button', { name: ALERT.card.sendExplanation }).click();
  await expect(page.getByText(EXPLANATION)).toBeVisible();
});
