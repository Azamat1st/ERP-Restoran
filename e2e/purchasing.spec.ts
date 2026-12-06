import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { openHelp } from './support/ui';
import { resetE2eDb } from './support/db';

// Таск 05: закупка с телефона (история 39), заказ поставщику → «Поделиться», охрана /p и API (R14.4, «только через
// Работать за: Закупщик»), съёмка только камерой, кнопки тревог закупки на /a/alerts, карточка «Объяснение» на /p,
// «Adminga jo'natish» на главной; «Исправить»/«Отменить» автора до приёмки (R16.4, D05) и «Акт закупки» без чека (R05.7). Данные кладутся командами домена прямо в erp_e2e.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });

const DAY = 86_400_000;
const QUESTION = 'Почему молоко дороже?';
const ru = (ns: string) => JSON.parse(readFileSync(`messages/ru/${ns}.json`, 'utf8'));
const uz = (ns: string) => JSON.parse(readFileSync(`messages/uz/${ns}.json`, 'utf8'));
const ALERT_LABEL = ru('alerts').action as Record<string, string>;
const NO_ACCESS = ru('common').noAccess.title as string;
const CAPTURE = ru('files').capture as Record<string, string>;
const ADMIN_SEND_UZ = uz('feedback').button as string;
// История 39: 5 позиций с ценами прошлой закупки, итого 2 750 ₽.
const STORY = [{ key: 'rice', qty: 10, rub: 40 }, { key: 'water', qty: 6, rub: 50 }, { key: 'lambMeat', qty: 2, rub: 900 },
  { key: 'sugar', qty: 5, rub: 30 }, { key: 'flour', qty: 4, rub: 25 }] as const;
const STORY_TOTAL_RUB = 2750;

let password = '';
let seed: { items: { name: string; qty: number }[]; market: string; dairy: string; rest1: string; milk: string; duplicateId: string;
  grain: string; toEdit: string; toCancel: string; cancelTask: string; act: string; actNumber: number };
let readStatus: (id: string) => Promise<string>;
let readTask: (id: string) => Promise<{ status: string; purchasedQty: number } | undefined>;

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T => {
  if (!r.ok) throw new Error(`seed: ${r.error.code}`);
  return r.data;
};

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { act, listAlerts, registerAlertType } = await import('../src/domain/alerts');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  const { createProduct, listLocations, listProducts, listSuppliers } = await import('../src/domain/catalog');
  const { getDocument } = await import('../src/domain/ledger');
  const { createTasks, listTasks, submitPurchase } = await import('../src/domain/purchasing');
  const { withTx } = await import('../src/domain/platform');
  password = WORLD_PASSWORD;
  // Сервер регистрирует виды сам (initDomain); здесь — только чтобы raise в этом процессе знал вид (другой файл мог уже зарегистрировать).
  const action = (id: string, isAsk = false) => ({ id, labelKey: `alerts.action.${id}`, ...(isAsk ? { isAsk } : {}) });
  if (!alertTypeDef('price_growth')) registerAlertType({ type: 'price_growth', actions: [action('accepted'), action('ask_purchaser', true)] });
  if (!alertTypeDef('receipt_total_mismatch')) registerAlertType({ type: 'receipt_total_mismatch', actions: [action('accepted'), action('ask_purchaser', true)] });
  if (!alertTypeDef('purchase_duplicate')) registerAlertType({ type: 'purchase_duplicate', actions: [action('duplicate'), action('not_duplicate')] });
  await resetE2eDb();
  const w = await makeWorld();
  const quick = (name: string) => createProduct(w.ctx.admin, { idempotencyKey: randomUUID(), name, group: null, baseUnit: 'kg', packUnits: [],
    isMeat: false, hasPieces: false, supplyLocationId: null });
  const ids: Record<string, string> = { ...w.products, sugar: must(await quick('Сахар [демо]')).id, flour: must(await quick('Мука [демо]')).id };
  type SeedLine = { productId: string; qty: number; pricePerUnit: number; taskIds?: string[] };
  const self = async (ctx: typeof w.ctx.purchaser, supplierId: string, lines: SeedLine[], receiptTotal: number | null, reason: string | null = null) =>
    must(await submitPurchase(ctx, { idempotencyKey: randomUUID(), kind: 'self', supplierId, toLocationId: w.loc.rest1, invoiceNumber: null,
      noReceipt: receiptTotal === null, receiptTotal, totalMismatchReason: reason, deliveryDate: null, deliveryNote: null, lines,
      photos: [receiptTotal === null ? { fileId: await fakePhoto(ctx, { purpose: 'goods' }), role: 'goods' as const }
        : { fileId: await fakePhoto(ctx, { purpose: 'receipt' }), role: 'receipt' as const }], clientCreatedAt: ctx.now.toISOString() }));
  // Прошлая закупка тех же 5 товаров — 3 дня назад: цены известны, товары в «частых».
  const threeDaysAgo = { ...w.ctx.purchaser, now: new Date(Date.now() - 3 * DAY) };
  await self(threeDaysAgo, w.suppliers.marketSeller, STORY.map((s) => ({ productId: ids[s.key], qty: s.qty, pricePerUnit: s.rub * 100 })), STORY_TOTAL_RUB * 100);
  // Молоко сегодня (список /a/alerts по умолчанию — за сегодня): 100 ₽ → 120 ₽ (рост цены), затем то же с другим итогом (разница по чеку + дубль).
  const today = w.ctx.purchaser;
  const milk = (rub: number) => [{ productId: w.products.milk, qty: 10, pricePerUnit: rub * 100 }];
  await self(today, w.suppliers.dairy, milk(100), 100_000);
  const grown = await self(today, w.suppliers.dairy, milk(120), 120_000);
  const duplicate = await self(today, w.suppliers.dairy, milk(120), 130_000, 'Опечатка в итоге');
  // Для «Исправить»/«Отменить»/акта — свой товар (цены истории 39 и молока не сдвигаются): правка цены, отмена с задачей, без чека.
  const buckwheat = must(await quick('Гречка [демо]')).id;
  const [editTask, cancelTask] = await withTx((tx) => createTasks(tx, { now: today.now }, [
    { productId: buckwheat, qty: 5, toLocationId: w.loc.rest1, origin: 'request' },
    { productId: buckwheat, qty: 3, toLocationId: w.loc.rest1, origin: 'request' }]));
  const grain = (qty: number, rub: number, taskId: string) => [{ productId: buckwheat, qty, pricePerUnit: rub * 100, taskIds: [taskId] }];
  const toEdit = await self(today, w.suppliers.marketSeller, grain(5, 40, editTask), 20_000);
  const toCancel = await self(today, w.suppliers.marketSeller, grain(3, 41, cancelTask), 12_300);
  const noReceipt = await self(today, w.suppliers.marketSeller, [{ productId: buckwheat, qty: 2, pricePerUnit: 11_000 }], null);
  const alerts = must(await listAlerts(w.ctx.admin, { type: ['price_growth'] })).items;
  const asked = alerts.find((a) => a.document?.id === grown.documentId)!;
  must(await act(w.ctx.admin, { alertId: asked.id, actionId: 'ask_purchaser', comment: QUESTION }));
  const name = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)!.name;
  const products = must(await listProducts(w.ctx.admin, {}));
  const suppliers = must(await listSuppliers(w.ctx.admin, {}));
  const locations = must(await listLocations(w.ctx.admin, {}));
  seed = { items: STORY.map((s) => ({ name: name(products, ids[s.key]), qty: s.qty })), market: name(suppliers, w.suppliers.marketSeller),
    dairy: name(suppliers, w.suppliers.dairy), rest1: name(locations, w.loc.rest1), milk: name(products, w.products.milk), duplicateId: duplicate.documentId,
    grain: name(products, buckwheat), toEdit: toEdit.documentId, toCancel: toCancel.documentId, cancelTask, act: noReceipt.documentId, actNumber: noReceipt.number };
  readStatus = async (id) => must(await getDocument(w.ctx.admin, { id })).status;
  readTask = async (id) => must(await listTasks(w.ctx.admin, { status: ['open', 'in_progress', 'done'] })).find((t) => t.id === id);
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

/** Настоящий JPEG, нарисованный браузером, — как снимок камеры. */
async function cameraShot(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#b33';
    g.fillRect(0, 0, 64, 64);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

const pick = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first();

test('история 39: закупка из 5 позиций с известными ценами — не больше 30 действий и 3 экранов; фото только камерой', async ({ page }) => {
  await signIn(page, 'purchaser');
  await page.goto('/p');
  let actions = 0;
  const step = async (fn: () => Promise<unknown>) => { actions += 1; await fn(); };
  const screens = new Set<string>();

  await step(() => page.getByRole('link', { name: 'Новая закупка' }).click());
  await page.waitForURL((url) => url.pathname === '/p/purchase');
  screens.add('form');
  await step(() => pick(page, seed.market).click());
  await step(() => page.getByLabel('Куда').selectOption({ label: seed.rest1 }));
  for (const [i, item] of seed.items.entries()) {
    await step(() => pick(page, item.name).click());
    await step(() => page.locator(`input[name="qty-${i}"]`).fill(String(item.qty)));
  }
  await step(() => page.locator('input[name="receiptTotal"]').fill(String(STORY_TOTAL_RUB)));
  await expect(page.getByText(ru('purchasing').warn.totalMatches)).toBeVisible();

  // PhotoCapture: только камера — capture="environment", кнопки «выбрать из галереи» нет.
  const camera = page.locator('input[type="file"]').first();
  await expect(camera).toHaveAttribute('capture', 'environment');
  await expect(page.getByText(CAPTURE.takePhoto)).toBeVisible();
  await expect(page.getByText(CAPTURE.chooseFile)).toHaveCount(0);
  const shot = await cameraShot(page);
  await step(() => camera.setInputFiles({ name: 'chek.jpg', mimeType: 'image/jpeg', buffer: shot }));
  await expect(page.getByText(CAPTURE.retake)).toBeVisible();

  await step(() => page.getByRole('button', { name: 'Дальше' }).click());
  const review = page.getByTestId('review');
  await expect(review).toBeVisible();
  screens.add('review');
  await expect(review).toContainText(`${seed.items[0].name}: 10 кг × 40`);
  await expect(review).toContainText(ru('purchasing').warn.totalMatches);
  await step(() => page.getByRole('button', { name: 'Сохранить' }).click());
  await expect(page.getByRole('status').filter({ hasText: 'Сохранено: Закупка №' })).toContainText('В пути');
  screens.add('saved');

  expect(actions).toBeLessThanOrEqual(30);
  expect(screens.size).toBeLessThanOrEqual(3);
});

test('заказ поставщику → экран «Отправить поставщику» с текстом заказа', async ({ page }) => {
  await signIn(page, 'purchaser');
  await page.goto('/p/purchase?kind=supplier_order');
  await pick(page, seed.dairy).click();
  await page.getByLabel('Куда').selectOption({ label: seed.rest1 });
  const tomorrow = new Date(Date.now() + DAY).toISOString().slice(0, 10);
  await page.getByLabel('Обещано поставщиком').fill(tomorrow);
  await page.getByLabel('Пометка доставки').fill('утро');
  await pick(page, seed.milk).click();
  await page.locator('input[name="qty-0"]').fill('20');
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  const text = page.getByTestId('share-text');
  await expect(text).toContainText('Заказ №');
  await expect(text).toContainText(seed.dairy);
  await expect(text).toContainText('утро');
  await expect(text).toContainText(seed.milk);
  await expect(page.getByRole('button', { name: 'Скопировать текст' })).toBeVisible();
});

test('главная /p: одна чёрная карточка, «Новая закупка», «Сегодня» ≤ 3, ≤ 8 плиток; «Спросили» и фильтры — на «Задачах»', async ({ page, baseURL }) => {
  await signIn(page, 'purchaser');
  await page.goto('/p');
  await expect(page.locator('[data-kpi="dark"]')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Новая закупка' })).toBeVisible();
  await expect(page.locator('[data-tour="today"] li')).not.toHaveCount(0);
  expect(await page.locator('[data-tour="today"] li').count()).toBeLessThanOrEqual(3);
  expect(await page.locator('[data-testid^="section-"]').count()).toBeLessThanOrEqual(8);
  await expect(page.getByTestId('section-pur_order')).toBeVisible();
  await page.getByTestId('home-card').click();
  await expect(page.getByRole('heading', { name: 'Мои задачи' })).toBeVisible();

  await page.goto('/tasks');
  await expect(page.locator('section[aria-labelledby="asked"]')).toBeVisible();
  const group = page.locator('a[href^="/tasks?group="]').first();
  await group.click();
  await expect(page.locator('a[aria-current="page"][href^="/tasks?group="]')).toHaveCount(1);

  await page.context().addCookies([{ name: 'locale', value: 'uz', url: baseURL! }]);
  await page.goto('/p');
  await expect((await openHelp(page)).getByRole('button', { name: ADMIN_SEND_UZ })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('/p и /api/purchases: менеджеру — «Нет доступа» и 403; админу — только через «Работать за: Закупщик»', async ({ page, baseURL }) => {
  const post = () => page.request.post('/api/purchases', { multipart: { payload: '{}' }, headers: { origin: baseURL! } });
  await signIn(page, 'rest1');
  await page.goto('/p');
  await expect(page.getByText(NO_ACCESS).first()).toBeVisible();
  await page.goto('/p/purchase');
  await expect(page.getByText(NO_ACCESS).first()).toBeVisible();
  expect((await post()).status()).toBe(403);

  await page.context().clearCookies();
  await signIn(page, 'admin');
  await page.goto('/p');
  await expect(page.getByText(NO_ACCESS).first()).toBeVisible();
  const refused = await post();
  expect(refused.status()).toBe(403);
  expect((await refused.json()).error.messageKey).toBe('purchasing.err.actAsPurchaser');
  await page.context().addCookies([{ name: 'act_as', value: 'purchaser', url: baseURL! }]);
  expect((await page.request.get('/api/purchaser/bootstrap')).status()).toBe(200);
  // Строки «Сегодня» админа ведут в `/a/alerts`: сеть снимает act_as, поэтому API проверен до открытия главной.
  await page.goto('/p');
  await expect(page.getByRole('link', { name: 'Новая закупка' })).toBeVisible();
});

test('тревоги закупки на /a/alerts: свои кнопки у каждого вида; «Дубль» отменяет закупку в пути', async ({ page }) => {
  await signIn(page, 'admin');
  const kinds: [string, string[]][] = [['price_growth', ['accepted', 'ask_purchaser']], ['receipt_total_mismatch', ['accepted', 'ask_purchaser']],
    ['purchase_duplicate', ['duplicate', 'not_duplicate']]];
  for (const [type, buttons] of kinds) {
    await page.goto(`/a/alerts?type=${type}`);
    for (const id of buttons) await expect(page.getByRole('button', { name: ALERT_LABEL[id], exact: true }).first()).toBeVisible();
  }
  await page.getByRole('button', { name: ALERT_LABEL.duplicate, exact: true }).first().click();
  await expect.poll(() => readStatus(seed.duplicateId)).toBe('cancelled');
});

const DOC = ru('purchasing').doc as Record<string, string> & { act: Record<string, string> };

test('R16.4: автор до приёмки исправляет цену — новая версия в «Истории»; чужому закупщику кнопок нет', async ({ page }) => {
  await signIn(page, 'purchaser2');
  await page.goto(`/doc/${seed.toEdit}`);
  await expect(page.getByRole('link', { name: DOC.edit, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: DOC.cancel, exact: true })).toHaveCount(0);

  await page.context().clearCookies();
  await signIn(page, 'purchaser');
  await page.goto(`/doc/${seed.toEdit}`);
  await page.getByRole('link', { name: DOC.edit, exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/p/purchase' && url.searchParams.get('edit') === seed.toEdit);
  await page.locator('input[name="price-0"]').fill('42');
  await page.locator('input[name="receiptTotal"]').fill('210');
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByLabel(ru('purchasing').ui.edit.reason).fill('Цена на ценнике другая');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await page.waitForURL((url) => url.pathname === `/doc/${seed.toEdit}` && url.searchParams.get('tab') === 'history');
  await expect(page.getByRole('article', { name: 'Версия 2' })).toBeVisible();
  await expect(page.getByText('Цена на ценнике другая').first()).toBeVisible();
});

test('R16.4 + D05: автор отменяет закупку с причиной — «Отменено», задача снова открыта', async ({ page }) => {
  expect((await readTask(seed.cancelTask))?.status).toBe('done');
  await signIn(page, 'purchaser');
  await page.goto(`/doc/${seed.toCancel}`);
  await page.getByRole('button', { name: DOC.cancel, exact: true }).click();
  await page.getByLabel(DOC.cancelReason).fill('Продавец вернул деньги');
  await page.getByRole('button', { name: DOC.cancelConfirm, exact: true }).click();
  await expect(page.getByText('Отменено').first()).toBeVisible();
  await expect(page.getByRole('link', { name: DOC.edit, exact: true })).toHaveCount(0);
  expect(await readStatus(seed.toCancel)).toBe('cancelled');
  expect(await readTask(seed.cancelTask)).toMatchObject({ status: 'open', purchasedQty: 0 });
});

test('R05.7: закупка «Без чека» на /doc/[id] — «Акт закупки» с продавцом, товаром, суммой и печатью', async ({ page }) => {
  await signIn(page, 'purchaser');
  await page.goto(`/doc/${seed.act}`);
  const act = page.locator('#purchase-act');
  await expect(act.getByRole('heading', { name: DOC.act.title.replace('{number}', String(seed.actNumber)) })).toBeVisible();
  await expect(act).toContainText(seed.market);
  await expect(act).toContainText(seed.grain);
  await expect(act).toContainText('220');
  await expect(act).toContainText('Закупщик');
  await page.evaluate(() => { (window as unknown as { printed: number }).printed = 0; window.print = () => { (window as unknown as { printed: number }).printed += 1; }; });
  await act.getByRole('button', { name: DOC.act.print }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
});

test('R05.7, безопасность: менеджер точки (цен не видит, слепой вид) акта и сумм не видит', async ({ page }) => {
  await signIn(page, 'rest1');
  await page.goto(`/doc/${seed.act}`);
  await expect(page.getByText(`№ ${seed.actNumber}`).first()).toBeVisible();
  await expect(page.locator('#purchase-act')).toHaveCount(0);
  // Ни итога акта, ни цены 110 ₽, ни суммы 220 ₽ (строка «Итого по чеку: Без чека» — не сумма).
  await expect(page.locator('main')).not.toContainText(`${DOC.act.total}:`);
  await expect(page.locator('main')).not.toContainText(/\b(110|220)\b/);
});
