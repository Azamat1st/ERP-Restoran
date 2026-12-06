import { randomUUID } from 'node:crypto';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { downloadXlsx, expandRows, exportFrom, localDate, msg, must, signIn, visibleText } from './support/ui';

// Таск 11, §18 № 9 (история 21): админ «Работать за точку» → Ресторан 1 → приёмка отгрузки склада → в журнале у приёмки метки
// «выполнил админ» и «не вслепую», в «Расхождениях» — «не вслепую», «выполнил админ» и принявший — админ. Отгрузка готовится командами домена.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const COMMON = msg('ru', 'common');
const RCV = msg('ru', 'receiving').ui;
const ID = msg('ru', 'identity');
const REP = msg('ru', 'reports');
const SHIPPED_KG = 10;
const COUNTED_KG = 8;

let password = '';
let today = '';
let transferNumber = 0;

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { getSettings } = await import('../src/domain/catalog/settings');
  const { withTx } = await import('../src/domain/platform');
  const { createDocument, postMovements } = await import('../src/domain/ledger');
  const { ship } = await import('../src/domain/movement');
  const { registerAlertType } = await import('../src/domain/alerts');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  // Сервер регистрирует виды сам; здесь — только недостающий вид, который поднимает отгрузка без заявки из этого процесса.
  if (!alertTypeDef('transfer_without_request')) registerAlertType({ type: 'transfer_without_request', actions: [] });
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  today = localDate((await getSettings()).timezone);
  // 50 кг риса на складе (выпуск «за склад» — подготовка) и отгрузка 10 кг в ресторан 1 с PIN грузчика.
  await withTx(async (tx) => {
    const doc = await createDocument(tx, { ...w.ctx.admin, actingLocationId: w.loc.warehouse }, { type: 'output', kind: null, status: 'posted',
      locationId: w.loc.warehouse, lines: [{ productId: w.products.rice, qty: 50 }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
  const shipped = must(await ship(w.ctx.warehouse, { idempotencyKey: randomUUID(), kind: 'without_request', requestId: null, toLocationId: w.loc.rest1,
    lines: [{ productId: w.products.rice, qty: SHIPPED_KG }], reasonCode: null, reasonText: 'на банкет', photoIds: [],
    carrier: { workerId: w.workers.loader.id, pin: w.workers.loader.pin }, overdraftConfirmed: false, clientCreatedAt: new Date().toISOString() }));
  transferNumber = shipped.number;
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('админ за ресторан 1 принимает отгрузку: плашка «Вы работаете за», приёмка с недостачей', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/act-as');
  await page.getByRole('button', { name: `Ресторан 1 · ${COMMON.locationType.restaurant}` }).click();
  await page.waitForURL((url) => url.pathname === '/l');
  const banner = page.getByRole('status').filter({ hasText: ID.actAs.banner.replace('{name}', 'Ресторан 1') });
  await expect(banner).toBeVisible();
  await page.goto('/tasks?source=receiving.await');
  await page.getByRole('link', { name: new RegExp(`№ ${transferNumber}\\b`) }).click();
  await page.locator('input[name="qty-0"]').fill(String(COUNTED_KG));
  await page.getByRole('button', { name: RCV.sheet.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: RCV.result.discrepancy })).toBeVisible();
  await banner.getByRole('button', { name: ID.actAs.exit }).click();
  await expect(banner).toHaveCount(0);
});

test('журнал: у приёмки ресторана метки «выполнил админ» и «не вслепую» — на экране и в .xlsx', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/journal');
  const table = page.getByTestId('table-journal');
  await expandRows(table);
  await expect(visibleText(table, new RegExp(`${REP.flag.byAdmin}, ${REP.flag.notBlind}|${REP.flag.notBlind}, ${REP.flag.byAdmin}`))).toBeVisible();
  const col = REP.col;
  const file = await downloadXlsx(page, exportFrom(page, table, REP.table.export), [col.docType, col.flags]);
  const receipt = file.rows.find((r) => r[col.docType] === COMMON.docType.receipt);
  expect(receipt, 'строка приёмки в журнале').toBeDefined();
  expect(receipt).toMatchObject({ [col.location]: 'Ресторан 1', [col.author]: 'Админ 1', [col.qty]: String(COUNTED_KG) });
  expect(receipt![col.flags].split(', ')).toEqual(expect.arrayContaining([REP.flag.byAdmin, REP.flag.notBlind]));
  // Отгрузку записал приёмщик склада — метки админа у неё нет.
  const transfer = file.rows.find((r) => r[col.docType] === COMMON.docType.transfer);
  expect(transfer![col.flags]).not.toContain(REP.flag.byAdmin);
});

test('«Расхождения»: приёмка ресторана 1 — «не вслепую: да», «выполнил админ: да», принял админ', async ({ page }, info) => {
  await signIn(page, 'admin', password);
  await page.goto(`/a/reports/discrepancies?period_from=${today}&period_to=${today}`);
  const table = page.getByTestId('table-discrepancies');
  await expandRows(table);
  await expect(visibleText(table, 'Ресторан 1')).toBeVisible();
  const col = REP.col;
  await expect(visibleText(table, col.byAdmin)).toBeVisible();
  // Строка таблицы — свой `tbody` (раскрытие лежит внутри него), на телефоне — карточка `listitem`: одна строка ресторана,
  // в ней «Да» дважды: «не вслепую» и «выполнил админ».
  const restaurant = table.locator(info.project.name === 'phone' ? '[role="listitem"]' : 'tbody').filter({ visible: true }).filter({ hasText: 'Ресторан 1' });
  await expect(restaurant.getByText(REP.bool.true, { exact: true })).toHaveCount(2);
  const file = await downloadXlsx(page, exportFrom(page, table, REP.table.export), [col.location, col.notBlind, col.byAdmin]);
  const row = file.rows.find((r) => r[col.location] === 'Ресторан 1');
  expect(row).toMatchObject({ [col.notBlind]: REP.bool.true, [col.byAdmin]: REP.bool.true, [col.receivedBy]: 'Админ 1' });
});

type NextWindow = { next: { router: { push: (href: string) => void; prefetch: (href: string) => void } } };

test('клиентский переход на адрес сети снимает «работу за точку»; предзагрузка адреса сети — нет', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/act-as');
  await page.getByRole('button', { name: `Ресторан 1 · ${COMMON.locationType.restaurant}` }).click();
  await page.waitForURL((url) => url.pathname === '/l');
  const banner = page.getByRole('status').filter({ hasText: ID.actAs.banner.replace('{name}', 'Ресторан 1') });
  await expect(banner).toBeVisible();
  // Предзагрузка (RSC-запрос без перехода) cookie не трогает.
  await page.evaluate(() => (window as unknown as NextWindow).next.router.prefetch('/a/journal'));
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(banner).toBeVisible();
  // Клиентский (soft) переход — не goto: страница не перезагружается.
  await page.evaluate(() => { (window as unknown as { __soft: boolean }).__soft = true; (window as unknown as NextWindow).next.router.push('/a/journal'); });
  await page.waitForURL((url) => url.pathname === '/a/journal');
  await expect(page.getByTestId('table-journal')).toBeVisible();
  await expect.poll(async () => (await page.context().cookies()).some((c) => c.name === 'act_as')).toBe(false);
  expect(await page.evaluate(() => (window as unknown as { __soft?: boolean }).__soft)).toBe(true);
  await expect(page.getByRole('status').filter({ hasText: ID.actAs.banner.replace('{name}', 'Ресторан 1') })).toHaveCount(0);
  // Без места /l ведёт себя как раньше: экран точки админу без act_as не открывается.
  await page.goto('/l');
  await expect(page.getByRole('status').filter({ hasText: ID.actAs.banner.replace('{name}', 'Ресторан 1') })).toHaveCount(0);
});
