import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { localDate, msg, signIn } from './support/ui';

// Таск 06: справочники денег на телефоне (Pixel 7) через собранную версию. Учредитель заводит ИП, счёт, терминал с комиссией,
// вносит начальный остаток и видит его в «Где деньги»; грузит справочник из файла; гл. бухгалтер кнопок справочников не видит.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });
test.skip(({ isMobile }) => !isMobile, 'справочники денег проверяются на телефоне');

const MONEY = msg('ru', 'money').refs;
const SAVE = 'Сохранить';
const ENTITY = 'ИП Спек';
const BANK_NUMBER = '40802810099900000001';
const RECON = 'SPEC-1';
const POINT = 'Ресторан 1';
const OPENING_RUB = 5000;

let password = '';
let today = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { ensureSystemArticles } = await import('../src/domain/money/refs');
  const { withTx } = await import('../src/domain/platform');
  const { getSettings } = await import('../src/domain/catalog/settings');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  await makeWorld();
  await withTx((tx) => ensureSystemArticles(tx, new Date()));
  today = localDate((await getSettings()).timezone); // ставка действует не раньше сегодняшнего дня
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

/** Блок справочника по заголовку: раскрыть «Добавить», заполнить поля, «Сохранить». */
async function addTo(page: Page, block: string, fill: (form: ReturnType<Page['locator']>) => Promise<void>) {
  const section = page.getByRole('region', { name: block, exact: true });
  // Страница гидратируется после первой отрисовки и может закрыть форму: открываем, пока не останется открытой.
  await expect(async () => {
    if ((await section.locator('details[open]').count()) === 0) await section.getByText(MONEY.new, { exact: true }).click();
    await expect(section.locator('details[open]')).toHaveCount(1, { timeout: 1500 });
  }).toPass();
  await fill(section);
  await section.getByRole('button', { name: SAVE }).click();
}

test('учредитель: ИП, счёт, терминал и комиссия', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/money/acquiring?tab=entities');
  await addTo(page, MONEY.block.entities, async (s) => { await s.getByLabel(MONEY.f.name).fill(ENTITY); });
  await expect(page.getByText(ENTITY, { exact: true }).first()).toBeVisible();

  await addTo(page, MONEY.block.accounts, async (s) => {
    await s.getByLabel(MONEY.f.legalEntityId).selectOption({ label: ENTITY });
    await s.getByLabel(MONEY.f.bank).fill('Спек-банк');
    await s.getByLabel(MONEY.f.accountNumber).fill(BANK_NUMBER);
  });
  await expect(page.getByText(BANK_NUMBER).first()).toBeVisible();

  await page.goto('/a/money/acquiring?tab=equipment');
  await addTo(page, MONEY.block.terminals, async (s) => {
    // Поля по порядку, а не по подписи: у EntityForm id поля = имя поля, и у ККТ выше те же `f-locationId`, `f-legalEntityId`.
    await s.locator('select').nth(0).selectOption({ label: POINT });
    await s.locator('select').nth(1).selectOption({ label: ENTITY });
    await s.locator('input[type="text"]').fill(RECON);
  });
  await expect(page.getByRole('link', { name: `${POINT} · ${RECON}` })).toBeVisible();

  const rates = page.getByLabel(MONEY.f.pct).locator('xpath=ancestor::form');
  await page.getByLabel(MONEY.f.target).selectOption({ label: `${POINT} · ${RECON}` });
  await page.getByLabel(MONEY.f.pct).fill('1.5');
  await page.getByLabel(MONEY.f.effectiveFrom).fill(today);
  await rates.getByRole('button', { name: SAVE }).click();
  await expect(page.getByText(MONEY.meta.rate.replace('{pct}', '1.5')).first()).toBeVisible();
});

test('учредитель: начальный остаток виден в «Где деньги»', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/money/flow?tab=opening');
  await page.getByLabel(MONEY.f.place).selectOption({ label: MONEY.opt.mainCash });
  await page.getByLabel(MONEY.f.amount).fill(String(OPENING_RUB));
  // Переход сразу после нажатия оборвал бы запрос: ждём ответ сервера.
  await Promise.all([page.waitForResponse((r) => r.request().method() === 'POST'), page.getByRole('button', { name: SAVE }).click()]);
  await page.goto('/a/money/flow?tab=where');
  const where = page.getByTestId('where-money');
  await expect(where).toContainText(MONEY.placeKind.main_cash);
  await expect(where).toContainText(/5[\s ]000/);
});

test('учредитель: справочник из файла — ошибки строк в проверке, потом запись', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/money/import?kind=legal_entity');
  const csv = (rows: string) => ({ name: 'ip.csv', mimeType: 'text/csv', buffer: Buffer.from(`name;inn;taxRegime\n${rows}`) });
  await page.getByTestId('import-file').setInputFiles(csv(';123456789012;УСН\n'));
  await page.getByRole('button', { name: msg('ru', 'money').refs.import.page.check }).click();
  await expect(page.getByTestId('import-errors')).toContainText(msg('ru', 'errors').field.required);

  await page.getByTestId('import-file').setInputFiles(csv('ИП Из Файла;;УСН\n'));
  await page.getByRole('button', { name: msg('ru', 'money').refs.import.page.check }).click();
  await page.getByRole('button', { name: msg('ru', 'money').refs.import.page.commit }).click();
  await expect(page.getByTestId('import-done')).toBeVisible();
  await page.goto('/a/money/acquiring?tab=entities');
  await expect(page.getByRole('link', { name: 'ИП Из Файла' })).toHaveCount(1);
});

test('учредитель: поля точки и поставщика сохраняются и видны в формах первого круга', async ({ page }) => {
  const { getDb } = await import('../src/db/client');
  const { locations, suppliers } = await import('../src/db/schema');
  const [location] = (await getDb().select().from(locations)).filter((l) => l.name === POINT);
  const [supplier] = await getDb().select().from(suppliers).limit(1);
  const save = () => Promise.all([page.waitForResponse((r) => r.request().method() === 'POST'), page.getByRole('button', { name: SAVE }).last().click()]);
  await signIn(page, 'admin', password);

  await page.goto(`/a/directory/locations?edit=${location.id}`);
  await page.getByLabel(MONEY.f.shiftMode).selectOption({ label: MONEY.opt.shiftDayNight });
  await page.getByLabel(MONEY.f.hasCashRegister).check();
  await page.getByLabel(MONEY.f.locationEntity).selectOption({ label: ENTITY });
  await save();
  await page.reload();
  await expect(page.getByLabel(MONEY.f.shiftMode)).toHaveValue('day_night');
  await expect(page.getByLabel(MONEY.f.hasCashRegister)).toBeChecked();
  await expect(page.getByLabel(MONEY.f.locationEntity).locator('option:checked')).toHaveText(ENTITY);

  await page.goto(`/a/directory/suppliers?edit=${supplier.id}`);
  await page.getByLabel(MONEY.f.inn).fill('770000000001');
  await page.getByLabel(MONEY.f.kind).selectOption({ label: MONEY.opt.kindMarket });
  await page.getByLabel(MONEY.f.debtLimit).fill('1500');
  await page.getByLabel(MONEY.f.paymentDelayDays).fill('7');
  await save();
  await page.reload();
  await expect(page.getByLabel(MONEY.f.inn)).toHaveValue('770000000001');
  await expect(page.getByLabel(MONEY.f.kind)).toHaveValue('market');
  await expect(page.getByLabel(MONEY.f.debtLimit)).toHaveValue('1500');
  await expect(page.getByLabel(MONEY.f.paymentDelayDays)).toHaveValue('7');
});

test('гл. бухгалтер: справочники учредителя — только просмотр, без кнопок и загрузки', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto('/a/money/acquiring?tab=entities');
  await expect(page.getByText(ENTITY, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(MONEY.viewOnly)).toBeVisible();
  await expect(page.getByText(MONEY.new, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: MONEY.import.page.open })).toHaveCount(0);
  const template = await page.request.get('/a/money/import/template?kind=legal_entity');
  expect(template.status()).toBe(403);
  // Право на вид проверяется до чтения тела: пустой запрос с верным Origin получает именно отказ по праву, а не «нет файла».
  const run = await page.request.post('/a/money/import/run?kind=legal_entity', { headers: { origin: 'http://localhost:3100' } });
  expect(run.status()).toBe(403);
  expect((await run.json()).error.meta?.reason).toBeUndefined();
});
