import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import pg from 'pg';
import { resetE2eDb } from './support/db';

// Таск 08 (§15, §18 № 4): закупка без сети на собранной версии в окне телефона — очередь, service worker, черновик с фото.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => !isMobile, 'телефонное окно');

const ru = (ns: string) => JSON.parse(readFileSync(`messages/ru/${ns}.json`, 'utf8'));
const OFFLINE = ru('offline');
let password = '';
let seed: { rice: string; market: string; rest1: string };
let myPurchases: () => Promise<number>;
let ids: { purchaser: string; purchaser2: string };

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { listLocations, listProducts, listSuppliers } = await import('../src/domain/catalog');
  const { getPurchaserHome, submitPurchase } = await import('../src/domain/purchasing');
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
  myPurchases = async () => must(await getPurchaserHome(w.ctx.purchaser)).recent.length;
  ids = { purchaser: w.ctx.purchaser.actor.userId, purchaser2: w.ctx.purchaser2.actor.userId };
});

async function signIn(page: Page, login = 'purchaser') {
  await page.goto('/login');
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

/** Главная регистрирует service worker; ждём, пока он управляет страницей и положил оболочку /p/purchase в кэш. */
async function waitForShell(page: Page) {
  await page.goto('/p');
  await expect.poll(() => page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    return navigator.serviceWorker.controller !== null && (await caches.match('/p/purchase')) !== undefined;
  }), { timeout: 30_000 }).toBe(true);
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

// У закупщика ещё нет своих закупок — частых поставщиков и товаров нет, ищем по имени (поиск идёт по кэшу справочника).
async function fillRice(page: Page, qty: string) {
  await page.getByRole('searchbox', { name: 'Найти поставщика' }).fill(seed.market);
  await page.getByRole('button', { name: seed.market, exact: true }).first().click();
  await page.getByLabel('Куда').selectOption({ label: seed.rest1 });
  await page.getByRole('searchbox', { name: 'Найти товар' }).fill(seed.rice);
  await page.getByRole('button', { name: seed.rice, exact: true }).first().click();
  await page.locator('input[name="qty-0"]').fill(qty);
  await page.locator('input[name="receiptTotal"]').fill(String(Number(qty) * 40));
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'chek.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await expect(page.getByText(ru('files').capture.retake)).toBeVisible(); // фото обработано и стоит в форме
}

/** Черновик в IndexedDB телефона уже держит фото (Blob) — запись идёт следом за вводом. */
const draftHasPhoto = (page: Page) => page.evaluate(() => new Promise<boolean>((resolve, reject) => {
  const open = indexedDB.open('erp-offline');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const req = open.result.transaction('drafts').objectStore('drafts').getAll();
    req.onsuccess = () => resolve(req.result.some((d: { value?: { slots?: { photo: { blob?: unknown } | null }[] } }) =>
      (d.value?.slots ?? []).some((s) => s.photo?.blob instanceof Blob)));
  };
}));

/** Документы на сервере с этим ключом идемпотентности: автор и время телефона. */
async function docsByKey(key: string): Promise<{ author: string; clientCreatedAt: Date | null }[]> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL_E2E });
  await client.connect();
  try {
    return (await client.query<{ author: string; clientCreatedAt: Date | null }>(
      'select author_user_id as author, client_created_at as "clientCreatedAt" from documents where idempotency_key = $1', [key])).rows;
  } finally {
    await client.end();
  }
}
const docsWithKey = async (key: string) => (await docsByKey(key)).length;

/** Записи хранилища IndexedDB телефона (Blob приходят пустыми объектами). */
const idbAll = <T,>(page: Page, store: 'outbox' | 'bootstrap' | 'drafts') => page.evaluate((name) => new Promise<T[]>((resolve, reject) => {
  const open = indexedDB.open('erp-offline');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const req = open.result.transaction(name).objectStore(name).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
  };
}), store);
type StoredItem = { idempotencyKey: string; state: string; payload: { clientCreatedAt: string } };
const outboxItems = async (page: Page) => (await idbAll<StoredItem>(page, 'outbox'))
  .map((i) => ({ key: i.idempotencyKey, state: i.state, createdAt: i.payload.clientCreatedAt }));

/** Страницы (HTML) в кэше service worker — в них данные вошедшего. */
const cachedPages = (page: Page) => page.evaluate(async () => {
  const pages: string[] = [];
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      if ((await cache.match(request))?.headers.get('content-type')?.includes('text/html')) pages.push(new URL(request.url).pathname);
    }
  }
  return pages;
});

async function logOut(page: Page) {
  await page.goto('/profile');
  await page.getByRole('button', { name: ru('identity').profile.logout, exact: true }).click();
  await page.waitForURL((url) => url.pathname.startsWith('/login'));
}

async function saveOffline(page: Page, context: BrowserContext) {
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('status').filter({ hasText: OFFLINE.queued.replace('{count}', '1') })).toBeVisible();
}

const nudgeOnline = async (context: BrowserContext) => { await context.setOffline(true); await context.setOffline(false); };

test('§18 № 4: без сети закупка сохранена → «Ждут отправки: 1» → сеть есть → на сервере одна закупка; три отправки одного элемента — один документ', async ({ page, context }) => {
  await signIn(page);
  await waitForShell(page);
  await page.goto('/p/purchase?kind=self');
  await fillRice(page, '2');

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('status').filter({ hasText: OFFLINE.queued.replace('{count}', '1') })).toBeVisible();
  await expect(page.getByText('Ждут отправки: 1')).toBeVisible();
  await expect(page.getByText('Нет связи', { exact: true })).toBeVisible();
  expect(await myPurchases()).toBe(0);

  // В элементе очереди нет id server action (40+ hex-знаков у Next): закупка переживает новую сборку.
  const stored = await idbAll<StoredItem>(page, 'outbox');
  expect(JSON.stringify(stored)).not.toMatch(/action|\b[0-9a-f]{40,}\b/i);
  const key = stored[0].idempotencyKey;

  // Первые две отправки сервер принимает, но ответ теряется в дороге — очередь повторяет с тем же ключом.
  const seen: { nextAction: string | undefined }[] = [];
  await page.route('**/api/purchases', async (route) => {
    seen.push({ nextAction: route.request().headers()['next-action'] });
    if (seen.length <= 2) {
      await route.fetch();
      await route.abort('connectionreset');
      return;
    }
    await route.continue();
  });
  await expect.poll(async () => { await nudgeOnline(context); return seen.length; }, { intervals: [1_000], timeout: 30_000 }).toBeGreaterThanOrEqual(3);
  await expect(page.getByRole('status').filter({ hasText: 'Отправлено: закупка №' })).toBeVisible();
  // Первые две попытки сервер обработал (ответ потерян), третья — повтор: при другом ключе документов было бы больше одного.
  expect(await docsWithKey(key)).toBe(1);
  expect(seen.every((s) => s.nextAction === undefined)).toBe(true);
  expect(await myPurchases()).toBe(1);
  await expect(page.getByText(/Ждут отправки/)).toHaveCount(0);
});

test('история 91 и 36: без сети — /offline с «Внести закупку», форма из кэша с «Данные от …»; закрыл посреди закупки → «Продолжить черновик?» со строками и фото', async ({ page, context }) => {
  await page.goto('/login');
  await page.evaluate(() => caches.open('erp-shell-old-build')); // кэш прошлой сборки
  await signIn(page);
  await waitForShell(page);
  const buildId = readFileSync('.next/BUILD_ID', 'utf8').trim();
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([`erp-shell-${buildId}`]);
  await context.setOffline(true);

  await page.goto('/p/stock');
  await expect(page.getByRole('heading', { name: OFFLINE.page.title })).toBeVisible();
  await page.getByRole('link', { name: OFFLINE.page.purchase }).click();
  await expect(page.getByText(/^Данные от \d{2}\.\d{2} \d{2}:\d{2}$/)).toBeVisible();
  await fillRice(page, '3');
  await expect.poll(() => draftHasPhoto(page)).toBe(true);

  await page.reload();
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(page.locator('input[name="qty-0"]')).toHaveValue('3');
  await expect(page.getByTestId('restored-photo').locator('img')).toBeVisible();
});

test('§15 401: сессия кончилась → «Войдите снова, чтобы отправить 1 закупку»; другой закупщик на телефоне её не отправляет; вошёл тот же — ушла', async ({ page, context }) => {
  const before = await myPurchases();
  await signIn(page);
  await waitForShell(page);
  await page.goto('/p/purchase?kind=self');
  await fillRice(page, '4');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('status').filter({ hasText: OFFLINE.queued.replace('{count}', '1') })).toBeVisible();

  await context.clearCookies({ name: 'sid' }); // сессия истекла, пока не было сети
  await page.goto('/p/purchase?kind=self'); // из кэша оболочки; очередь пробует при открытии и по `online`
  await expect.poll(async () => { await nudgeOnline(context); return page.getByText('Войдите снова, чтобы отправить 1 закупку').isVisible(); },
    { intervals: [1_000], timeout: 30_000 }).toBe(true);
  expect(await myPurchases()).toBe(before);

  await signIn(page, 'purchaser2');
  const posts: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/purchases') posts.push(r.url()); });
  // Главная закупщика при открытии отправляет очередь и обновляет кэш справочника — ответ кэша значит, что отправщик уже отработал.
  const refreshed = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/purchaser/bootstrap');
  await page.goto('/p');
  await refreshed;
  await expect(page.getByText(/Ждут отправки|Войдите снова/)).toHaveCount(0); // чужая закупка в его очереди не видна
  expect(posts).toHaveLength(0);
  expect(await myPurchases()).toBe(before);

  await context.clearCookies({ name: 'sid' });
  await signIn(page);
  await page.goto('/p');
  await expect.poll(myPurchases, { timeout: 15_000 }).toBe(before + 1);
  await expect(page.getByText(/Ждут отправки|Войдите снова/)).toHaveCount(0);
});

test('§15 403/409/422: элемент в «Не отправлено» с текстом ошибки → «Открыть и исправить» — форма с данными и тем же ключом', async ({ page }) => {
  const before = await myPurchases();
  await signIn(page);
  await page.goto('/p/purchase?kind=self');
  await fillRice(page, '5');
  const denied = ru('purchasing').err.actAsPurchaser as string;
  await page.route('**/api/purchases', (route) => route.fulfill({ status: 403, contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: { code: 'FORBIDDEN', messageKey: 'purchasing.err.actAsPurchaser' } }) }));
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByText(denied)).toBeVisible();
  await page.unroute('**/api/purchases');

  await page.goto('/p');
  const failed = page.getByTestId('outbox-failed');
  await expect(page.getByRole('heading', { name: 'Не отправлено: 1' })).toBeVisible();
  await expect(failed).toContainText(denied);
  await expect(page.getByText(/Ждут отправки/)).toHaveCount(0);
  const [rejected] = await outboxItems(page);
  expect(rejected.state).toBe('failed');
  await failed.getByRole('link', { name: OFFLINE.fix }).click();
  await expect(page.locator('input[name="qty-0"]')).toHaveValue('5');
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Сохранено: Закупка №' })).toBeVisible();
  const [fixed] = await docsByKey(rejected.key); // ушла с тем же ключом
  expect(await docsWithKey(rejected.key)).toBe(1);
  expect(fixed.clientCreatedAt?.toISOString()).toBe(rejected.createdAt); // время закупки — первое «Сохранить» (решение SPEC 5)
  expect(await outboxItems(page)).toEqual([]);
  expect(await myPurchases()).toBe(before + 1);
  await page.goto('/p');
  await expect(page.getByTestId('outbox-failed')).toHaveCount(0);
});

test('§15 владелец: A поставил закупку в очередь и вышел; B без сети заводит свою — уходит только закупка B с автором B, закупка A ждёт A', async ({ page, context }) => {
  await signIn(page);
  await waitForShell(page);
  await page.goto('/p/purchase?kind=self');
  await fillRice(page, '6');
  await saveOffline(page, context);
  const [itemA] = await outboxItems(page);

  // Связь вернулась, но до сервера закупок не достучаться — A выходит, его закупка остаётся в телефоне.
  await page.route('**/api/purchases', (route) => route.abort('internetdisconnected'));
  await context.setOffline(false);
  await logOut(page);
  await signIn(page, 'purchaser2');
  await waitForShell(page);
  await page.unroute('**/api/purchases');

  await page.goto('/p/purchase?kind=self');
  await fillRice(page, '7');
  await saveOffline(page, context); // «ждёт отправки (1)» — закупка A в очереди B не считается
  const itemB = (await outboxItems(page)).find((i) => i.key !== itemA.key)!;

  await expect.poll(async () => { await nudgeOnline(context); return docsWithKey(itemB.key); }, { intervals: [1_000], timeout: 30_000 }).toBe(1);
  expect((await docsByKey(itemB.key))[0].author).toBe(ids.purchaser2);
  expect(await docsWithKey(itemA.key)).toBe(0);
  expect((await outboxItems(page)).map((i) => i.key)).toEqual([itemA.key]);

  // И сервер не примет чужую закупку под сессией B: владелец в запросе не совпал — ответ как без входа.
  const denied = await page.evaluate(async (owner) => {
    const form = new FormData();
    form.set('payload', '{}');
    const r = await fetch('/api/purchases', { method: 'POST', body: form, headers: { 'X-Outbox-Owner': owner } });
    return { status: r.status, code: ((await r.json()) as { error?: { code?: string } }).error?.code };
  }, ids.purchaser);
  expect(denied).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
});

test('шрифты D·Nur лежат в кэше оболочки: первый вход без сети идёт своим шрифтом, а не системным', async ({ page }) => {
  await signIn(page);
  await waitForShell(page);
  await expect.poll(() => page.evaluate(async () => {
    const names = await Promise.all((await caches.keys()).filter((k) => k.startsWith('erp-shell-')).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)));
    return names.flat().some((p) => /^\/_next\/static\/media\/.+\.woff2$/.test(p));
  }), { timeout: 30_000 }).toBe(true);
});

test('деньги: после выхода без сети цен не достать — справочные данные и страницы с данными пользователя стёрты', async ({ page, context }) => {
  await signIn(page);
  await waitForShell(page);
  await expect.poll(async () => (await idbAll(page, 'bootstrap')).length).toBe(1);
  expect(await cachedPages(page)).toContain('/p/purchase');

  await logOut(page);
  expect(await idbAll(page, 'bootstrap')).toEqual([]);
  expect(await cachedPages(page)).toEqual([]);
  await context.setOffline(true);
  await page.goto('/p/purchase?kind=self');
  await expect(page.getByRole('heading', { name: /Нет связи/ })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(seed.rice);
});

test('§15 сервер сбоит подряд (5xx, не JSON) → «Не отправлено» с кодом; «Повторить» — ушла', async ({ page, context }) => {
  const before = await myPurchases();
  await signIn(page);
  await page.goto('/p/purchase?kind=self');
  await fillRice(page, '8');
  await page.route('**/api/purchases', (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<html>Bad gateway</html>' }));
  await page.getByRole('button', { name: 'Дальше' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('status').filter({ hasText: OFFLINE.queued.replace('{count}', '1') })).toBeVisible();

  await page.goto('/p');
  const failed = page.getByTestId('outbox-failed');
  await expect.poll(async () => { await nudgeOnline(context); return failed.count(); }, { intervals: [1_000], timeout: 30_000 }).toBe(1);
  await expect(failed).toContainText('код 502');
  await page.unroute('**/api/purchases');
  await failed.getByRole('button', { name: OFFLINE.retry }).click();
  await expect.poll(myPurchases).toBe(before + 1);
  await expect(page.getByTestId('outbox-failed')).toHaveCount(0);
});
