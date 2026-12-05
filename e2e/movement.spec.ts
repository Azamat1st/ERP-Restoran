import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';

// Таск 09: §18 № 3 — заявка ресторана → сборка на складе → PIN грузчика (сначала неверный) → «в пути» → слепая приёмка в ресторане;
// по пути — «Отправлено» с маршрутом, «Заявки на сборку» и «Мои заявки» на главной, «Остатки» склада после отгрузки.
// §7: отправитель отменяет отгрузку до приёмки; админ исправляет принятую отгрузку с причиной, и сверка пересчитывается.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const ru = (ns: string) => JSON.parse(readFileSync(`messages/ru/${ns}.json`, 'utf8'));
const MV = ru('movement');
const DV = ru('docview');
const RCV = ru('receiving').ui;
const COMMON = ru('common');
const PIN = COMMON.pin;
type World = Awaited<ReturnType<(typeof import('../src/testkit'))['makeWorld']>>;
let w: World;
const LOADER = 'Грузчик 1';
const RICE = 'Рис';
let password = '';
let loaderPin = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { withTx } = await import('../src/domain/platform');
  const { createDocument, postMovements } = await import('../src/domain/ledger');
  const { registerAlertType } = await import('../src/domain/alerts');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  // Сервер регистрирует виды сам; здесь — только недостающий вид, который поднимает отгрузка без заявки из этого процесса.
  if (!alertTypeDef('transfer_without_request')) registerAlertType({ type: 'transfer_without_request', actions: [] });
  password = WORLD_PASSWORD;
  await resetE2eDb();
  w = await makeWorld();
  loaderPin = w.workers.loader.pin;
  // 50 кг риса на складе — выпуском от админа «за склад» (подготовка данных, не сценарий).
  const asWarehouse = { ...w.ctx.admin, actingLocationId: w.loc.warehouse };
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asWarehouse, { type: 'output', kind: null, status: 'posted', locationId: w.loc.warehouse,
      lines: [{ productId: w.products.rice, qty: 50 }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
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

function must<T>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`seed: ${r.error.code}`);
  return r.data;
}

/** Подготовка, не сценарий: склад отгружает рис в ресторан 1 без заявки (PIN грузчика). */
async function shipRice(qty: number) {
  const { ship } = await import('../src/domain/movement');
  return must(await ship(w.ctx.warehouse, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
    lines: [{ productId: w.products.rice, qty }], reasonCode: null, reasonText: 'на банкет', photoIds: [],
    carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: new Date().toISOString() }));
}

/** Подготовка: ресторан 1 принимает отгрузку вслепую с количеством qty. */
async function receiveRice(documentId: string, qty: number) {
  const { confirmReceipt, getBlindSheet } = await import('../src/domain/receiving');
  const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId }));
  must(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: new Date().toISOString(),
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty })) }));
}

async function pressPin(page: Page, pin: string) {
  for (const digit of pin) await page.getByRole('button', { name: digit, exact: true }).click();
  await page.getByRole('button', { name: PIN.submit, exact: true }).click();
}

test('№ 3: заявка ресторана → сборка на складе → PIN грузчика (сначала неверный) → «в пути» → слепая приёмка', async ({ page }) => {
  // Ресторан: форма → «Отправлено» с маршрутом на склад.
  await signIn(page, 'rest1');
  await page.goto('/l');
  await page.getByRole('link', { name: MV.home.op.request, exact: true }).click();
  await expect(page.getByRole('heading', { name: MV.request.newTitle })).toBeVisible();
  await page.getByRole('button', { name: RCV.sheet.addProduct }).click();
  await page.getByPlaceholder(/товар/i).fill(RICE);
  await page.getByRole('button', { name: RICE, exact: true }).click();
  await page.locator('input[name="qty-0"]').fill('10');
  await page.getByRole('button', { name: MV.request.submit }).click();
  const sent = page.getByRole('status').filter({ hasText: 'отправлена' });
  await expect(sent).toContainText(/Заявка № \d+ отправлена/);
  await expect(sent).toContainText('Склад: позиций 1');
  const requestNumber = Number((await sent.textContent())!.match(/№ (\d+)/)![1]);

  // Склад: «Заявки на сборку» → лист (собрано = остаток) → «Кто везёт» → грузчик → неверный PIN → верный → «Отгружено».
  await signIn(page, 'warehouse');
  await page.goto('/l');
  await expect(page.getByRole('heading', { name: MV.home.toPick })).toBeVisible();
  await page.getByRole('link', { name: new RegExp(`Заявка № ${requestNumber}\\b`) }).click();
  await expect(page.locator('input[name="picked-0"]')).toHaveValue('10');
  await expect(page.getByText('По учёту: 50 кг')).toBeVisible();
  await page.getByRole('button', { name: MV.pick.next }).click();
  await expect(page.getByRole('heading', { name: MV.carrier.title })).toBeVisible();
  await page.getByRole('button', { name: LOADER }).click();
  await expect(page.getByText(`${RICE} 10 кг`)).toBeVisible();
  await pressPin(page, loaderPin === '0000' ? '1111' : '0000');
  await expect(page.getByText(PIN.attemptsLeft.replace('{count}', '4'))).toBeVisible();
  await pressPin(page, loaderPin);
  const shipped = page.getByRole('status').filter({ hasText: MV.carrier.done });
  await expect(shipped).toContainText(MV.carrier.done);
  await expect(shipped).toContainText(/Накладная № \d+ в пути/);
  const transferNumber = Number((await shipped.textContent())!.match(/№ (\d+)/)![1]);

  // Остаток склада уменьшен: 50 − 10.
  await page.goto('/l/stock');
  await expect(page.getByRole('listitem').filter({ hasText: RICE })).toContainText('40 кг');

  // Ресторан: «Ждут приёмки» → слепой лист без количеств → 10 кг → «Сошлось»; заявка — «принято».
  await signIn(page, 'rest1');
  await page.goto('/l');
  const item = page.getByRole('link', { name: new RegExp(`${ru('common').docKind.by_request} № ${transferNumber}\\b`) });
  await expect(item).toBeVisible();
  await expect(item).not.toContainText('10 кг');
  await item.click();
  await page.locator('input[name="qty-0"]').fill('10');
  await page.getByRole('button', { name: RCV.sheet.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: RCV.result.match })).toBeVisible();
  await page.goto('/l');
  await page.getByRole('link', { name: new RegExp(`Заявка № ${requestNumber}\\b`) }).click();
  await expect(page.getByText(MV.lineState.received, { exact: true })).toBeVisible();

  // «Мои заявки» — таблица отчёта my_requests: номер ведёт к той же заявке.
  await page.goto('/l/requests');
  await page.getByRole('link', { name: String(requestNumber), exact: true }).click();
  await expect(page.getByRole('heading', { name: MV.request.viewTitle.replace('{number}', String(requestNumber)) })).toBeVisible();
  await expect(page.getByText(MV.lineState.received, { exact: true })).toBeVisible();
});

test('§7: склад отменяет свою отгрузку до приёмки — она уходит из «Ждут приёмки» ресторана; у ресторана кнопок нет', async ({ page }) => {
  const shipped = await shipRice(5);
  const title = `${COMMON.docType.transfer} № ${shipped.number}`;
  await signIn(page, 'rest1');
  await page.goto('/l');
  const item = page.getByRole('link', { name: new RegExp(`${COMMON.docKind.without_request} № ${shipped.number}\\b`) });
  await expect(item).toBeVisible();
  await page.goto(`/doc/${shipped.documentId}`);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('button', { name: DV.cancel.transfer, exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: MV.doc.correct, exact: true })).toHaveCount(0);

  await signIn(page, 'warehouse');
  await page.goto(`/doc/${shipped.documentId}`);
  await expect(page.getByRole('link', { name: MV.doc.correct, exact: true })).toBeVisible();
  await page.locator('input[name="cancelReason"]').fill('ошиблись точкой');
  await page.getByRole('button', { name: DV.cancel.transfer, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: DV.cancel.transfer, exact: true }).click();
  await expect(page.getByText(COMMON.docStatus.cancelled, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: DV.cancel.transfer, exact: true })).toHaveCount(0);

  await signIn(page, 'rest1');
  await page.goto('/l');
  await expect(page.getByRole('heading', { name: RCV.home.awaiting })).toBeVisible();
  await expect(item).toHaveCount(0);
});

test('§7: админ исправляет принятую отгрузку с обязательной причиной — сверка на /doc/[id] меняется', async ({ page }) => {
  const shipped = await shipRice(10);
  await receiveRice(shipped.documentId, 10);
  await signIn(page, 'admin');
  await page.goto(`/doc/${shipped.documentId}`);
  const comparison = page.getByRole('region', { name: RCV.doc.comparison });
  await expect(comparison.getByText(RCV.result.match, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: DV.cancel.transfer, exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: MV.doc.correct, exact: true }).click();
  await expect(page.getByRole('heading', { name: MV.doc.correctTitle.replace('{number}', String(shipped.number)) })).toBeVisible();
  await page.locator('input[name="qty-0"]').fill('12');
  await page.getByRole('button', { name: RCV.doc.save }).click();
  await expect(page.getByText(ru('errors').field.required)).toBeVisible();
  await page.locator('textarea[name="reason"]').fill('отгрузили 12, а не 10');
  await page.getByRole('button', { name: RCV.doc.save }).click();
  await page.waitForURL((url) => url.pathname === `/doc/${shipped.documentId}`);
  await expect(comparison.getByText(RCV.result.discrepancy, { exact: true })).toBeVisible();
  await expect(comparison.getByText(RCV.result.match, { exact: true })).toHaveCount(0);
});
