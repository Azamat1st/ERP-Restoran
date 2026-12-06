import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, must, signIn } from './support/ui';

// Таск 05 (часть A1, истории 14–16, решение 6.7): учредитель закрывает прошлый месяц по товару → на карточке отгрузки того месяца
// у отправителя нет «Исправить» / «Отменить», вместо них полоса «Месяц закрыт» → просьба → «Разрешить» в /a/alerts → отмена проходит.
// Второй сценарий (условие ревью 04): админ «за Маркет» завершает ревизию — «Сравнить с выручкой» ведёт в отчёт «Ревизии Маркета» этой точки.
// Третий (решение 6.7, починка ревью 05): «Исправить приёмку» прячет закрытый месяц самой приёмки, а не документа карточки.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });
test.skip(({ isMobile }) => !isMobile, 'закрытый месяц и ревизию Маркета проходят с телефона (проект phone)');

const MV = msg('ru', 'movement');
const SM = MV.stockMonth.ui;
const INV = MV.inventory;
const DV = msg('ru', 'docview');
const COMMON = msg('ru', 'common');
const ALERTS = msg('ru', 'alerts');
const REPORTS = msg('ru', 'reports');
const RV = msg('ru', 'receiving');
const DAY_MS = 86_400_000;

type World = Awaited<ReturnType<(typeof import('../src/testkit'))['makeWorld']>>;
let w: World;
let password = '';
/** Отгрузка склада в ресторан 1, записанная в прошлом месяце (не принята). */
let shipped: { documentId: string; number: number };
let lastMonth = '';
/** Отгрузка прошлого месяца, принятая рестораном в этом (приёмка — в открытом месяце). */
let lateReceivedTransferId = '';
/** Закупка прошлого месяца с приёмкой того же месяца (закупка остаток не двигает, приёмка — двигает). */
let closedReceiptPurchaseId = '';

/** Пять дней до первого числа текущего месяца — прошлый месяц в любом поясе бизнеса. */
function lastMonthMoment(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12) - 5 * DAY_MS);
}

type Ctx = import('../src/domain/platform/types').Ctx;
/** Приёмка вслепую: все строки листа — по `qty`. */
async function receiveAll(ctx: Ctx, documentId: string, qty: number) {
  const { confirmReceipt, getBlindSheet } = await import('../src/domain/receiving');
  const sheet = must(await getBlindSheet(ctx, { documentId }));
  must(await confirmReceipt(ctx, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: ctx.now.toISOString(),
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty })) }));
}

test.beforeAll(async () => {
  const { fakePhoto, makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { submitPurchase } = await import('../src/domain/purchasing');
  const { withTx } = await import('../src/domain/platform');
  const { createDocument, postMovements } = await import('../src/domain/ledger');
  const { ship, startInventory, saveInventoryCounts, finishInventory } = await import('../src/domain/movement');
  const { registerAlertType } = await import('../src/domain/alerts');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  // Отгрузку без заявки этот процесс пишет сам — вид её тревоги нужен и здесь (остальные виды регистрирует сервер).
  if (!alertTypeDef('transfer_without_request')) registerAlertType({ type: 'transfer_without_request', actions: [] });
  password = WORLD_PASSWORD;
  await resetE2eDb();
  w = await makeWorld();

  // Документы прошлого месяца — доменом с часами прошлого месяца (`created_at = ctx.now`; `clock.set` вне Vitest бросает).
  const at = lastMonthMoment();
  lastMonth = at.toISOString().slice(0, 7);
  const asWarehouse = { ...w.ctx.admin, actingLocationId: w.loc.warehouse, now: at };
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asWarehouse, { type: 'output', kind: null, status: 'posted', locationId: w.loc.warehouse,
      lines: [{ productId: w.products.rice, qty: 50 }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
  const s = must(await ship({ ...w.ctx.warehouse, now: new Date(at.getTime() + 60_000) }, { idempotencyKey: randomUUID(), kind: 'without_request',
    requestId: null, toLocationId: w.loc.rest1, lines: [{ productId: w.products.rice, qty: 5 }], reasonCode: null, reasonText: 'на банкет',
    photoIds: [], carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: at.toISOString() }));
  shipped = { documentId: s.documentId, number: s.number };

  // Решение 6.7: признак «месяц закрыт» у ссылки «Исправить приёмку» — у самой приёмки.
  const late = must(await ship({ ...w.ctx.warehouse, now: new Date(at.getTime() + 120_000) }, { idempotencyKey: randomUUID(), kind: 'without_request',
    requestId: null, toLocationId: w.loc.rest1, lines: [{ productId: w.products.rice, qty: 3 }], reasonCode: null, reasonText: 'в ресторан',
    photoIds: [], carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: at.toISOString() }));
  await receiveAll({ ...w.ctx.rest1, now: new Date() }, late.documentId, 3);
  lateReceivedTransferId = late.documentId;
  const asPurchaser = { ...w.ctx.purchaser, now: new Date(at.getTime() + 180_000) };
  const purchase = must(await submitPurchase(asPurchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.dairy,
    toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: 4_000, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, clientCreatedAt: asPurchaser.now.toISOString(), lines: [{ productId: w.products.rice, qty: 4, unit: null, pricePerUnit: 1_000, priceConfirmed: true }],
    photos: [{ fileId: await fakePhoto(asPurchaser), role: 'receipt' as const }] }));
  await receiveAll({ ...w.ctx.warehouse, now: new Date(at.getTime() + 240_000) }, purchase.documentId, 4);
  closedReceiptPurchaseId = purchase.documentId;

  // Маркет: первая ревизия — «Начальные остатки» (доменом), вторую завершает админ в браузере.
  const market = () => ({ ...w.ctx.market, now: new Date() });
  const sheet = must(await startInventory(market(), { idempotencyKey: randomUUID() }));
  must(await saveInventoryCounts(market(), { inventoryId: sheet.inventoryId, counts: [{ productId: w.products.rice, qty: 20 }] }));
  must(await finishInventory(market(), { inventoryId: sheet.inventoryId, blanks: 'keep_book' }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const band = (page: Page) => page.getByTestId('stock-month-closed');
const cancelButton = (page: Page) => page.getByRole('button', { name: DV.cancel.transfer, exact: true });
const correctLink = (page: Page) => page.getByRole('link', { name: MV.doc.correct, exact: true });

test('закрытый месяц: кнопок правки нет → просьба → учредитель «Разрешить» → отгрузка отменяется', async ({ page }) => {
  // История 14: учредитель закрывает прошлый месяц для всей сети.
  await signIn(page, 'admin', password);
  await page.goto('/a/stock-months');
  const row = page.locator(`li[data-month="${lastMonth}"]`);
  await row.getByRole('button', { name: SM.close, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: SM.close, exact: true }).click();
  await expect(row.getByText(SM.closed, { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: SM.close, exact: true })).toHaveCount(0);

  // История 15, решение 6.7: у отправителя вместо «Исправить» / «Отменить» — полоса «Месяц закрыт» с просьбой.
  await signIn(page, 'warehouse', password);
  await page.goto(`/doc/${shipped.documentId}`);
  await expect(page.getByRole('heading', { name: `${COMMON.docType.transfer} № ${shipped.number}` })).toBeVisible();
  await expect(band(page)).toBeVisible();
  await expect(band(page).getByText(SM.bandHint)).toBeVisible();
  await expect(cancelButton(page)).toHaveCount(0);
  await expect(correctLink(page)).toHaveCount(0);

  await band(page).getByRole('button', { name: SM.ask, exact: true }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: SM.ask, exact: true })).toBeDisabled();
  await sheet.getByLabel(SM.reason).fill('ошиблись точкой');
  await sheet.getByRole('button', { name: SM.ask, exact: true }).click();
  await expect(band(page).getByText(SM.pending, { exact: true })).toBeVisible();
  await expect(band(page).getByRole('button', { name: SM.ask, exact: true })).toHaveCount(0);
  await expect(cancelButton(page)).toHaveCount(0);

  // История 16: учредитель решает просьбу кнопкой тревоги «Правка закрытого периода».
  await signIn(page, 'admin', password);
  await page.goto('/a/alerts?type=closed_period_edit');
  const card = page.getByRole('article', { name: ALERTS.type.closed_period_edit });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('ошиблись точкой');
  const acted = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/a/alerts') && r.ok());
  await card.getByRole('button', { name: ALERTS.action.allow, exact: true }).click();
  await acted;
  await page.reload();
  await expect(card).toHaveCount(0);

  // С разрешением обычные кнопки возвращаются, и отмена проходит.
  await signIn(page, 'warehouse', password);
  await page.goto(`/doc/${shipped.documentId}`);
  await expect(band(page).getByText(SM.approved, { exact: true })).toBeVisible();
  await expect(correctLink(page)).toBeVisible();
  await page.locator('input[name="cancelReason"]').fill('ошиблись точкой');
  await cancelButton(page).click();
  await page.getByRole('dialog').getByRole('button', { name: DV.cancel.transfer, exact: true }).click();
  await expect(page.getByText(COMMON.docStatus.cancelled, { exact: true })).toBeVisible();
  await expect(cancelButton(page)).toHaveCount(0);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width, 'страница шире экрана').toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('админ за Маркет завершает ревизию — «Сравнить с выручкой» открывает «Ревизии Маркета» этой точки', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/act-as');
  await page.getByRole('button', { name: `Маркет · ${COMMON.locationType.market}` }).click();
  await page.waitForURL((url) => url.pathname === '/l');
  await page.goto('/l/inventory');
  await page.getByRole('button', { name: INV.ui.market.start }).click();
  const rice = page.getByRole('listitem').filter({ hasText: 'Рис' });
  await rice.locator('input').first().fill('18');
  await page.keyboard.press('Tab');
  await expect(rice.getByText(INV.ui.save.saved)).toBeVisible();
  await page.getByRole('button', { name: INV.ui.finish, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^(${INV.ui.confirm.finish}|${INV.ui.confirm.keepBook})$`) }).click();
  await expect(page.getByRole('heading', { name: new RegExp(INV.ui.market.resultTitle.replace('{number}', '\\d+')) })).toBeVisible();

  await page.getByRole('link', { name: INV.ui.market.compare, exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/a/reports/market_revisions' && url.searchParams.get('location') === w.loc.market);
  await expect(page.getByRole('heading', { name: REPORTS.title.market_revisions })).toBeVisible();
});

test('«Исправить приёмку» смотрит на месяц самой приёмки: отгрузка закрытого месяца с приёмкой в открытом — есть, закупка с приёмкой закрытого — нет', async ({ page }) => {
  // Прошлый месяц закрыт первым сценарием.
  const comparison = (p: Page) => p.getByRole('heading', { name: RV.ui.doc.comparison, exact: true });
  const fixReceipt = (p: Page) => p.getByRole('link', { name: RV.ui.doc.correctReceipt, exact: true });
  await signIn(page, 'admin', password);
  await page.goto(`/doc/${lateReceivedTransferId}`);
  await expect(comparison(page)).toBeVisible();
  await expect(band(page)).toBeVisible();
  await expect(fixReceipt(page)).toBeVisible();

  await page.goto(`/doc/${closedReceiptPurchaseId}`);
  await expect(comparison(page)).toBeVisible();
  await expect(page.getByRole('link', { name: RV.ui.doc.correctPurchase, exact: true })).toBeVisible();
  await expect(fixReceipt(page)).toHaveCount(0);
});
