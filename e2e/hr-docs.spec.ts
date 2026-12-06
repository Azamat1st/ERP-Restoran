import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 24: кадровые документы. Управляющий с телефона загружает договор и не видит ни списка, ни дат; бух. по ИП ведёт договор с продлением
// и отмечает МВД; бух. по ИП чужого ИП карточку не открывает. Данные кладутся командами домена прямо в erp_e2e.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
let password = '';
let employeeId = '';

test.beforeAll(async () => {
  const { eq } = await import('drizzle-orm');
  const { getDb } = await import('../src/db/client');
  const { employees } = await import('../src/db/schema');
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { makePayrollWorld } = await import('../src/testkit/payrollWorld');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const p = await makePayrollWorld(w);
  employeeId = p.official;
  await getDb().update(employees).set({ citizenship: 'Узбекистан', hireDate: '2026-12-01' }).where(eq(employees.id, p.official));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('телефон: управляющий загружает договор с согласием и не видит списка, договора и МВД', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'файл с телефона');
  await signIn(page, 'rest1', password);
  await page.goto(`/employee/${employeeId}`);
  await expect(page.getByTestId('hr-upload')).toBeVisible();
  await expect(page.getByTestId('hr-contract')).toHaveCount(0);
  await expect(page.getByTestId('hr-mvd')).toHaveCount(0);
  await page.getByTestId('hr-upload-kind').selectOption('contract');
  await page.getByTestId('hr-upload-file').setInputFiles({ name: 'contract.jpg', mimeType: 'image/jpeg', buffer: JPEG });
  await expect(page.getByTestId('hr-upload-submit')).toBeDisabled();
  await page.getByTestId('hr-upload-consent').check();
  await page.getByTestId('hr-upload-submit').click();
  await expect(page.getByTestId('hr-upload-done')).toBeVisible();
  await expect(page.getByTestId('hr-doc-link')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});

test('бух. по ИП: договор с продлением, пересечение отклоняется, отметка МВД, файл открывается', async ({ page, isMobile }) => {
  await signIn(page, 'ipacc', password);
  await page.goto(`/employee/${employeeId}`);
  if (isMobile) expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  const link = page.getByTestId('hr-doc-link');
  if (await link.count()) expect((await page.request.get((await link.first().getAttribute('href'))!)).status()).toBe(200);
  await page.getByTestId('hr-period-from').fill('2026-12-01');
  await page.getByTestId('hr-period-to').fill('2027-02-28');
  await page.getByTestId('hr-period-submit').click();
  await expect(page.getByTestId('hr-period')).toHaveCount(1);
  await page.getByTestId('hr-period-from').fill('2027-02-01');
  await page.getByTestId('hr-period-to').fill('2027-06-30');
  await page.getByTestId('hr-period-submit').click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page.getByTestId('hr-period')).toHaveCount(1);
  await page.getByTestId('hr-period-from').fill('2027-03-01');
  await page.getByTestId('hr-period-to').fill('');
  await page.getByTestId('hr-period-submit').click();
  await expect(page.getByTestId('hr-period')).toHaveCount(2);
  await expect(page.getByTestId('hr-period').nth(1)).toContainText('бессрочно');
  await page.getByTestId('hr-mvd-date').fill('2026-12-02');
  await page.getByTestId('hr-mvd-submit').click();
  await expect(page.getByTestId('hr-mvd').getByText('Уведомление отправлено 02.12.2026')).toBeVisible();
});

test('бух. по ИП чужого ИП карточку не открывает, кадровых блоков нет', async ({ page }) => {
  await signIn(page, 'ipacc2', password);
  await page.goto(`/employee/${employeeId}`);
  await expect(page.getByTestId('hr-docs')).toHaveCount(0);
  await expect(page.getByTestId('hr-contract')).toHaveCount(0);
});

test('маршрут загрузки: без сессии 401, чужой — 403 до чтения тела, файл больше 10 МБ — отказ с Result', async ({ page, request }) => {
  const url = `/api/hr/documents?employeeId=${employeeId}`;
  const multipart = (buffer: Buffer) => ({ idempotencyKey: crypto.randomUUID(), kind: 'passport', consent: 'true', file: { name: 'p.jpg', mimeType: 'image/jpeg', buffer } });
  expect((await request.post(url, { multipart: multipart(JPEG) })).status()).toBe(401);
  await signIn(page, 'ipacc2', password);
  const origin = new URL(page.url()).origin;
  const stranger = await page.request.post(url, { multipart: multipart(JPEG), headers: { origin } });
  expect(stranger.status()).toBe(403);
  expect(await stranger.json()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  await page.context().clearCookies();
  await signIn(page, 'rest1', password);
  const huge = await page.request.post(url, { multipart: multipart(Buffer.alloc(11 * 1024 * 1024, 1)), headers: { origin } });
  expect(huge.status()).toBe(422);
  expect(await huge.json()).toMatchObject({ ok: false, error: { fields: { file: 'files.tooLarge' } } });
});
