import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { tapTile, awaitingRow } from './support/ui';

// Таск 10, половина A: §18 № 6 — цех: выдача работнику под PIN (сначала неверный, «Не согласен» ничего не пишет) → выпуск →
// отгрузка в Маркет → Маркет принимает туши «по одной». Дёшево рядом: списание с причиной и фото, возврат поставщику.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });
test.skip(({ isMobile }) => !isMobile, 'телефонное окно сотрудника (§18)');

const ru = (ns: string) => JSON.parse(readFileSync(`messages/ru/${ns}.json`, 'utf8'));
const MV = ru('movement');
const RCV = ru('receiving').ui;
const COMMON = ru('common');
const PIN = COMMON.pin;
const CAPTURE = ru('files').capture as Record<string, string>;
type World = Awaited<ReturnType<(typeof import('../src/testkit'))['makeWorld']>>;
let w: World;
let password = '';
const MEAT = 'Баранина';
const CARCASS = 'Туша барана';
const ISSUE_WORKER = 'Работник цеха 1';
const CARRIER = 'Работник цеха 2';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { withTx } = await import('../src/domain/platform');
  const { createDocument, postMovements } = await import('../src/domain/ledger');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  w = await makeWorld();
  // Остаток цеха — выпуском от админа «за цех» (подготовка данных, не сценарий): 20 кг баранины и 3 туши на 60 кг.
  const asCex = { ...w.ctx.admin, actingLocationId: w.loc.cex };
  await withTx(async (tx) => {
    const doc = await createDocument(tx, asCex, { type: 'output', kind: null, status: 'posted', locationId: w.loc.cex,
      lines: [{ productId: w.products.lambMeat, qty: 20 }, { productId: w.products.lambCarcass, qty: 60, pieces: 3 }], idempotencyKey: randomUUID() });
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

async function pressPin(page: Page, pin: string) {
  for (const digit of pin) await page.getByRole('button', { name: digit, exact: true }).click();
  await page.getByRole('button', { name: PIN.submit, exact: true }).click();
}

async function addProduct(page: Page, name: string) {
  await page.getByRole('button', { name: RCV.sheet.addProduct }).click();
  await page.getByPlaceholder(/товар/i).fill(name);
  await page.getByRole('button', { name, exact: true }).click();
}

/** Сколько документов вида type записано у точки — проверка «ничего не записано» после «Не согласен». */
async function docCount(type: string): Promise<number> {
  const { sql } = await import('drizzle-orm');
  const { getDb } = await import('../src/db/client');
  const { rows } = await getDb().execute(sql`SELECT count(*)::int AS n FROM documents WHERE type = ${type} AND location_id = ${w.loc.cex}`);
  return Number((rows[0] as { n: number }).n);
}

/** Настоящий JPEG, нарисованный браузером, — как снимок камеры. */
async function cameraShot(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#3a6';
    g.fillRect(0, 0, 64, 64);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

async function takePhoto(page: Page) {
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await expect(page.getByText(CAPTURE.retake)).toBeVisible();
}

/** Поле рядом с подписью (у полей штук и «по одной» нет своего label). */
const inputNextTo = (page: Page, text: string, side: 'before' | 'after') =>
  page.getByText(text, { exact: true }).locator(side === 'after' ? 'xpath=following-sibling::input' : 'xpath=preceding-sibling::input');

test('№ 6: цех — выдача под PIN (неверный, «Не согласен») → выпуск → отгрузка в Маркет → Маркет принимает туши «по одной»', async ({ page }) => {
  const cexPins = w.workers.cexWorkers.map((x) => x.pin);
  await signIn(page, 'cex');

  // Выдача: работник и строка → «Передать» → экран работника → неверный PIN → «Не согласен» → строки целы, ничего не записано.
  await page.goto('/l');
  // Разделка готова: у мясного цеха выдача — первый пункт листа «Производство» (Общее решение 13).
  await tapTile(page, 'produce', MV.issue.title);
  await page.getByRole('button', { name: ISSUE_WORKER, exact: true }).click();
  await addProduct(page, MEAT);
  await page.locator('input[name="qty-0"]').fill('5');
  await page.getByRole('button', { name: MV.issue.hand, exact: true }).click();
  await expect(page.getByText(PIN.youReceive.replace('{summary}', `${MEAT} 5 кг`))).toBeVisible();
  await pressPin(page, cexPins[0] === '0000' ? '1111' : '0000');
  await expect(page.getByText(PIN.attemptsLeft.replace('{count}', '4'))).toBeVisible();
  await page.getByRole('button', { name: PIN.reject, exact: true }).click();
  await expect(page.locator('input[name="qty-0"]')).toHaveValue('5');
  expect(await docCount('issue')).toBe(0);

  // Снова «Передать» → верный PIN → «Выдано» с номером документа.
  await page.getByRole('button', { name: MV.issue.hand, exact: true }).click();
  await pressPin(page, cexPins[0]);
  const issued = page.getByRole('status').filter({ hasText: MV.issue.done });
  await expect(issued).toContainText(/Документ № \d+/);
  expect(await docCount('issue')).toBe(1);

  // Выпуск: что получилось и кто делал → «Записано».
  await page.goto('/l');
  // Строка действия мясного цеха — «Разделка»; выпуск — пункт листа «Производство».
  await tapTile(page, 'produce', MV.output.title);
  await addProduct(page, MEAT);
  await page.locator('input[name="qty-0"]').fill('8');
  await page.locator('select[name="worker-0"]').selectOption({ label: ISSUE_WORKER });
  await page.getByRole('button', { name: MV.output.submit, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: MV.output.done })).toContainText(/Документ № \d+/);

  // Остаток баранины: 20 − 5 + 8.
  await page.goto('/l/stock');
  await expect(page.getByRole('listitem').filter({ hasText: MEAT })).toContainText('23 кг');

  // Отгрузка в Маркет: 2 туши на 40 кг → «Кто везёт» → PIN работника → «Отгружено».
  await page.goto('/l');
  await tapTile(page, 'ship');
  await page.getByLabel(MV.ship.to).selectOption({ label: 'Маркет' });
  await addProduct(page, CARCASS);
  await page.locator('input[name="qty-0"]').fill('40');
  await inputNextTo(page, COMMON.qty.pieces, 'before').fill('2');
  await page.locator('input[name="reasonText"]').fill('туши на продажу');
  await page.getByRole('button', { name: MV.pick.next }).click();
  await page.getByRole('button', { name: CARRIER, exact: true }).click();
  await pressPin(page, cexPins[1]);
  const shipped = page.getByRole('status').filter({ hasText: MV.carrier.done });
  await expect(shipped).toContainText(/Накладная № \d+ в пути/);
  const transferNumber = Number((await shipped.textContent())!.match(/№ (\d+)/)![1]);

  // Маркет: «Ждут приёмки» → слепой лист → «По одной»: 19,5 и 20,5 кг → «Сошлось».
  await signIn(page, 'market');
  await page.goto('/tasks?source=receiving.await');
  await awaitingRow(page, transferNumber).click();
  await page.getByRole('button', { name: COMMON.qty.byOne, exact: true }).click();
  await inputNextTo(page, COMMON.qty.pieceN.replace('{n}', '1'), 'after').fill('19,5');
  await page.getByRole('button', { name: COMMON.qty.addPiece, exact: true }).click();
  await inputNextTo(page, COMMON.qty.pieceN.replace('{n}', '2'), 'after').fill('20,5');
  await expect(page.locator('input[name="qty-0"]')).toHaveValue('40');
  await page.getByRole('button', { name: RCV.sheet.confirm }).click();
  await expect(page.getByRole('status').filter({ hasText: RCV.result.match })).toBeVisible();
});

test('списание в цехе: причина и фото → «Записано»', async ({ page }) => {
  await signIn(page, 'cex');
  await page.goto('/l');
  await tapTile(page, 'writeOff');
  await addProduct(page, MEAT);
  await page.locator('input[name="qty-0"]').fill('1');
  await page.getByRole('button', { name: MV.writeOff.reasonCodes.spoiled, exact: true }).click();
  const submit = page.getByRole('button', { name: MV.writeOff.submit, exact: true });
  await expect(submit).toBeDisabled(); // без фото не записать (§14)
  await takePhoto(page);
  // Черновик держит и снимок: после перезагрузки «Продолжить» возвращает строки, причину и фото — записать можно сразу.
  await page.reload();
  await page.getByRole('button', { name: COMMON.draft.restore, exact: true }).click();
  await expect(page.getByTestId('restored-photo')).toBeVisible();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole('status').filter({ hasText: MV.writeOff.done })).toContainText(/Документ № \d+/);
  expect(await docCount('write_off')).toBe(1);
});

test('возврат поставщику из цеха: поставщик, причина, фото → «Записано»', async ({ page }) => {
  await signIn(page, 'cex');
  await page.goto('/l');
  await tapTile(page, 'return', MV.supplierReturn.title);
  await page.locator('select[name="supplierId"]').selectOption({ label: 'Мясной двор' });
  await addProduct(page, MEAT);
  await page.locator('input[name="qty-0"]').fill('2');
  await page.getByRole('button', { name: MV.supplierReturn.reasonCodes.defect, exact: true }).click();
  await takePhoto(page);
  await page.getByRole('button', { name: MV.supplierReturn.submit, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: MV.supplierReturn.done })).toContainText(/Документ № \d+/);
  expect(await docCount('supplier_return')).toBe(1);
});
