import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { must, signIn } from './support/ui';
import { resetE2eDb } from './support/db';

// Таск 12: «Зарплатная ведомость» — гл. бухгалтер и учредитель проводят месяц по статусам, плитка главной равна итогу экрана,
// управляющий видит только «к выдаче» своей точки, файл и печать. Данные кладутся командами домена прямо в erp_e2e.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const MONTH = '2026-12';
const SHEET = `/a/payroll?tab=sheet&month=${MONTH}`;
let password = '';
let seeded: { employeeId: string; rest1: import('../src/testkit').World['ctx']['rest1'] };

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { makePayrollWorld } = await import('../src/testkit/payrollWorld');
  const { recordTimesheet } = await import('../src/domain/payroll');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const p = await makePayrollWorld(w);
  seeded = { employeeId: p.unofficial, rest1: w.ctx.rest1 };
  for (const workDate of ['2026-12-02', '2026-12-03']) {
    must(await recordTimesheet(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, workDate,
      entries: [{ employeeId: p.unofficial, shifts: 1, hours: 8, pieces: 0 }, { employeeId: p.official, shifts: 1, hours: 8, pieces: 0 }] }));
  }
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('компьютер: ведомость по точкам, «Проверено» и «Утверждено» по ролям, плитка главной равна итогу', async ({ page, isMobile }) => {
  test.skip(isMobile, 'таблица и статусы — на компьютере');
  await signIn(page, 'chief', password);
  await page.goto(SHEET);
  await expect(page.getByTestId('sheet-heading')).toContainText('декабрь 2026');
  await expect(page.getByTestId('sheet-row')).toHaveCount(4);
  await expect(page.getByRole('columnheader', { name: 'На карту' }).first()).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Наличными' }).first()).toBeVisible();
  const group = page.getByTestId('sheet-group').first();
  await group.getByRole('button', { name: 'Проверено' }).click();
  await expect(group.getByText('Проверено').first()).toBeVisible();
  await expect(group.getByRole('button', { name: 'Утверждено' })).toHaveCount(0);
  const remaining = (await page.getByTestId('sheet-tile-remaining').innerText()).split('\n').find((l) => /\d/.test(l)) ?? '';
  await page.goto('/a');
  await expect(page.getByTestId('tile-payroll')).toContainText(remaining.trim());

  await page.context().clearCookies();
  await signIn(page, 'admin', password);
  await page.goto(SHEET);
  const adminGroup = page.getByTestId('sheet-group').first();
  await adminGroup.getByRole('button', { name: 'Утверждено' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Утверждено' }).click();
  await expect(adminGroup.getByText('Утверждено').first()).toBeVisible();
  await page.goto('/a');
  const tile = page.getByTestId('tile-payroll');
  await expect(tile).toContainText(remaining.trim());
  await tile.click();
  await expect(page).toHaveURL(/\/a\/payroll\?month=2026-12/);
});

test('телефон: ведомость — карточки без горизонтальной прокрутки', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'карточки — на телефоне');
  await signIn(page, 'chief', password);
  await page.goto(SHEET);
  await expect(page.getByTestId('sheet-card')).toHaveCount(4);
  await expect(page.getByTestId('sheet-row').first()).toBeHidden();
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.getByTestId('sheet-card').first().getByText('Подробнее').click();
  await expect(page.getByTestId('sheet-card').first().getByText('Начислено')).toBeVisible();
});

test('управляющий: вкладка «К выдаче» — только своя точка и без ставок', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'управляющий работает с телефона');
  await signIn(page, 'rest1', password);
  await page.goto('/l/staff?tab=to_pay');
  await expect(page.getByTestId('to-pay-tab')).toBeVisible();
  await expect(page.getByTestId('sheet-card')).toHaveCount(2);
  await expect(page.getByText('[демо] Сотрудник второй точки')).toHaveCount(0);
  await expect(page.getByText('Оклад в месяц')).toHaveCount(0);
  expect(await noHorizontalScroll(page)).toBe(true);
});

test('компьютер: выгрузка CSV и печать ведомости и листка', async ({ page, isMobile }) => {
  test.skip(isMobile, 'выгрузка и печать — с компьютера');
  await signIn(page, 'chief', password);
  const csv = await page.request.get(`/a/payroll/export?month=${MONTH}&format=csv`);
  expect(csv.status()).toBe(200);
  const text = await csv.text();
  expect(text).toContain('Сотрудник;Должность;Точка');
  expect(text).toContain('[демо] Сотрудник официальный');
  const xlsx = await page.request.get(`/a/payroll/export?month=${MONTH}&format=xlsx`);
  expect(xlsx.headers()['content-type']).toContain('spreadsheetml');
  await page.goto(`/a/payroll/print?month=${MONTH}`);
  await expect(page.getByTestId('print-sheet')).toContainText('Зарплатная ведомость');
  await expect(page.getByTestId('print-sheet')).toContainText('[демо] Сотрудник неофициальный');
  await page.goto(SHEET);
  await page.getByRole('link', { name: 'Расчётный листок' }).first().click();
  await expect(page.getByTestId('print-sheet')).toContainText('Расчётный листок');
});

test('компьютер: корректировка выше порога — «Проверено» гл. бухгалтера, «Утверждено» учредителя, строка в «Задачах»', async ({ page, isMobile }) => {
  test.skip(isMobile, 'решения принимают с компьютера');
  const { addAdjustment } = await import('../src/domain/payroll');
  must(await addAdjustment(seeded.rest1, { idempotencyKey: randomUUID(), employeeId: seeded.employeeId, month: MONTH, kind: 'bonus', amount: 10_000_00, reason: 'за аврал' }));
  await signIn(page, 'chief', password);
  await page.goto('/tasks?group=decide');
  await expect(page.getByText('Проверить корректировку: [демо] Сотрудник неофициальный')).toBeVisible();
  await page.goto(`/a/payroll?tab=check&month=${MONTH}`);
  const row = page.getByTestId('pending-adjustment');
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Проверено' }).click();
  await expect(row.getByText('Ждёт утверждения')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Утверждено' })).toHaveCount(0);

  await page.context().clearCookies();
  await signIn(page, 'admin', password);
  await page.goto(`/a/payroll?tab=check&month=${MONTH}`);
  await page.getByTestId('pending-adjustment').getByRole('button', { name: 'Утверждено' }).click();
  await expect(page.getByTestId('pending-adjustment')).toHaveCount(0);
});
