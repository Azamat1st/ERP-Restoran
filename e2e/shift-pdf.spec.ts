import { expect, type Locator, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, pressPin, signIn } from './support/ui';

// Таск 19 (R48): PDF вместо фото Z-отчёта и чека расхода — онлайн и через офлайн-очередь смены;
// учредитель на карточке отчёта дня открывает оба файла по ссылкам «PDF» и «Чек». Телефонное окно: офлайн — только в нём.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 180_000 });
test.skip(({ isMobile }) => !isMobile, 'телефонное окно');

const R = msg('ru', 'cash').report;
const CARD = msg('ru', 'cash').card;
const COMMON = msg('ru', 'common');
const FILES = msg('ru', 'files');
const OFFLINE = msg('ru', 'offline');
const OPENED_RUB = 1000;
const CASH_RUB = 5000;
const CARD_RUB = 7000;
const EXPENSE_RUB = 1500; // выше порога «фото чека» по умолчанию (1 000)
const REST2_PIN = '4826';
/** Настоящая сигнатура PDF: сервер узнаёт файл по байтам, а не по имени и типу из браузера. */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const pdfFile = (name: string) => ({ name, mimeType: 'application/pdf', buffer: PDF });
let password = '';
let rest1Pin = '';
const loc = { rest1: '', rest2: '' };

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { getDb } = await import('../src/db/client');
  const { locations } = await import('../src/db/schema');
  const { createWorker } = await import('../src/domain/identity');
  const { inArray } = await import('drizzle-orm');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  rest1Pin = w.workers.rest1Worker.pin;
  Object.assign(loc, { rest1: w.loc.rest1, rest2: w.loc.rest2 });
  await getDb().update(locations).set({ hasCashRegister: true }).where(inArray(locations.id, [w.loc.rest1, w.loc.rest2]));
  const worker = await createWorker(w.ctx.admin, { idempotencyKey: 'shift-pdf-rest2', fullName: '[демо] Сотрудник ресторана 2', locationId: w.loc.rest2, pin: REST2_PIN });
  if (!worker.ok) throw new Error(`seed: ${worker.error.code}`);
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

/** Вид сохранённых файлов Z и чека расхода сданной смены точки — по `files.mime`. */
async function storedKinds(locationId: string) {
  const { getDb } = await import('../src/db/client');
  const { dailyReports, files, shiftLines, shifts, zReports } = await import('../src/db/schema');
  const { and, eq } = await import('drizzle-orm');
  const db = getDb();
  const submitted = await db.select({ id: shifts.id }).from(shifts).innerJoin(dailyReports, eq(dailyReports.id, shifts.reportId))
    .where(and(eq(dailyReports.locationId, locationId), eq(shifts.status, 'submitted')));
  if (submitted.length !== 1) return { shifts: submitted.length, z: [], receipts: [] };
  const z = await db.select({ mime: files.mime }).from(zReports).innerJoin(files, eq(files.id, zReports.photoFileId)).where(eq(zReports.shiftId, submitted[0].id));
  const receipts = await db.select({ mime: files.mime }).from(shiftLines).innerJoin(files, eq(files.id, shiftLines.photoFileId))
    .where(and(eq(shiftLines.shiftId, submitted[0].id), eq(shiftLines.kind, 'expense')));
  return { shifts: 1, z: z.map((r) => r.mime), receipts: receipts.map((r) => r.mime) };
}

async function dailyReportId(locationId: string): Promise<string> {
  const { getDb } = await import('../src/db/client');
  const { dailyReports } = await import('../src/db/schema');
  const { eq } = await import('drizzle-orm');
  const [row] = await getDb().select({ id: dailyReports.id }).from(dailyReports).where(eq(dailyReports.locationId, locationId));
  return row.id;
}

/** Выручка наличными с номером Z и PDF Z вместо фото. */
async function cashWithZPdf(page: Page) {
  await page.locator('input[name^="cash-"]').fill(String(CASH_RUB));
  await page.locator('input[name^="z-"]').fill('41');
  await page.getByTestId('pdf-z_report').setInputFiles(pdfFile('z.pdf'));
  await expect(page.getByTestId('attached-z_report')).toContainText(R.pdfAttached.replace('{label}', R.zPhoto));
  await page.locator('input[name^="card-"]').first().fill(String(CARD_RUB));
}

/** Расход из кассы выше порога: строка просит чек, вместо фото — PDF. */
async function expenseWithReceiptPdf(page: Page) {
  await page.getByRole('button', { name: R.addExpense }).click();
  const row: Locator = page.locator('div').filter({ has: page.getByLabel(R.payee) }).filter({ has: page.getByRole('button', { name: R.remove }) }).last();
  await row.getByLabel(R.article).selectOption({ index: 1 });
  await row.getByLabel(R.payee).fill('[демо] Хозмаг');
  await row.locator('input[inputmode="decimal"]').fill(String(EXPENSE_RUB));
  await row.getByTestId('pdf-receipt').setInputFiles(pdfFile('receipt.pdf'));
  await expect(row.getByTestId('attached-receipt')).toContainText(R.pdfAttached.replace('{label}', R.receiptPhoto));
}

/** Пересчёт при закрытии ровно по ожиданию и подпись второго по PIN. */
async function closeTogether(page: Page, pin: string) {
  await page.locator('input[name="closing"]').fill(String(OPENED_RUB + CASH_RUB - EXPENSE_RUB));
  await page.locator('select[name="signer"]').selectOption({ index: 1 });
  await page.getByRole('button', { name: R.confirmCount }).click();
  await pressPin(page, pin, COMMON.pin.submit);
  await expect(page.getByTestId('closing-result')).toContainText('Ожидалось');
}

test('онлайн: PDF Z и PDF чека расхода засчитываются, как фото; не PDF под видом PDF — отказ', async ({ page }) => {
  await signIn(page, 'rest1', password);
  await page.goto('/l/report');
  await page.locator('input[name="opened"]').fill(String(OPENED_RUB));
  await page.getByRole('button', { name: R.open, exact: true }).click();
  await page.getByRole('button', { name: R.continue }).click();

  // файл с типом PDF, но не PDF по байтам: сервер отказывает, слот остаётся пустым
  await page.getByTestId('pdf-z_report').setInputFiles({ name: 'z.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf at all') });
  await expect(page.getByText(FILES.badTypeOrPdf)).toBeVisible();
  await expect(page.getByTestId('attached-z_report')).toHaveCount(0);

  await cashWithZPdf(page);
  await expenseWithReceiptPdf(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await closeTogether(page, rest1Pin);
  await page.getByRole('button', { name: R.submit, exact: true }).click();
  await expect(page.getByTestId('shift-done')).toContainText(R.submittedTag);
  expect(await storedKinds(loc.rest1)).toEqual({ shifts: 1, z: ['application/pdf'], receipts: ['application/pdf'] });
});

test('без сети: PDF Z и чека ждут в телефоне и уходят со сменой через очередь', async ({ page, context }) => {
  await signIn(page, 'rest2', password);
  await page.goto('/l/report');
  await page.locator('input[name="opened"]').fill(String(OPENED_RUB));
  await page.getByRole('button', { name: R.open, exact: true }).click();
  await expect(page.getByTestId('opened')).toBeVisible();
  // оболочка кладётся в кэш при переходе: заходим заново и ждём, пока в кэше окажется форма открытой смены, а не открытие
  await page.goto('/l/report');
  await expect.poll(() => page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const hit = navigator.serviceWorker.controller !== null ? await caches.match('/l/report') : undefined;
    const html = hit ? await hit.text() : '';
    return html.includes('name=\\"closing\\"') || html.includes('name="closing"');
  }), { timeout: 30_000 }).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('input[name^="cash-"]')).toBeVisible();
  await cashWithZPdf(page);
  await expect(page.getByTestId('attached-z_report')).toContainText(OFFLINE.shift.photoSaved);
  await expenseWithReceiptPdf(page);
  await expect(page.getByTestId('attached-receipt')).toContainText(OFFLINE.shift.photoSaved);
  await closeTogether(page, REST2_PIN);
  await page.getByRole('button', { name: R.submit, exact: true }).click();
  await expect(page.getByTestId('shift-queued')).toHaveAttribute('data-state', 'pending');
  expect((await storedKinds(loc.rest2)).shifts).toBe(0);

  await context.setOffline(false);
  await expect(page.getByTestId('shift-done')).toContainText(R.submittedTag, { timeout: 60_000 });
  expect(await storedKinds(loc.rest2)).toEqual({ shifts: 1, z: ['application/pdf'], receipts: ['application/pdf'] });
});

/** Карточка отчёта дня точки: «PDF» у Z и «Чек» у расхода скачивают файл (сервер отдаёт PDF только attachment — JS из PDF не исполняется на домене). */
async function downloadsBothPdfs(page: Page, locationId: string) {
  await page.goto(`/money/report/${await dailyReportId(locationId)}`);
  await expect(page.getByTestId('daily-report')).toBeVisible();
  const z = page.getByTestId('z-pdf');
  await expect(z).toHaveText(CARD.pdf);
  await expect(page.getByTestId('z-photo')).toHaveCount(0);
  const receipt = page.getByTestId('receipt-file');
  await expect(receipt).toHaveAttribute('data-kind', 'pdf');
  await expect(receipt).toContainText(CARD.receiptFile);
  for (const link of [z, receipt]) {
    await expect(link).toHaveAttribute('download', '');
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
    const response = await page.request.get((await link.getAttribute('href'))!);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/pdf');
    expect(response.headers()['content-disposition']).toMatch(/^attachment; filename=".+\.pdf"$/);
    expect((await response.body()).subarray(0, 5).toString()).toBe('%PDF-');
  }
}

test('учредитель на карточке отчёта дня скачивает PDF Z и чек по ссылкам', async ({ page }) => {
  await signIn(page, 'admin', password);
  for (const locationId of [loc.rest1, loc.rest2]) await downloadsBothPdfs(page, locationId);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('гл. бухгалтер, которому открыт отчёт дня, скачивает те же PDF (не только загрузивший)', async ({ page }) => {
  await signIn(page, 'chief', password);
  await downloadsBothPdfs(page, loc.rest1);
});
