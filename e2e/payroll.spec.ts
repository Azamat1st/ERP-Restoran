import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { must, signIn } from './support/ui';
import { resetE2eDb } from './support/db';

// Таск 07: «Зарплатный проект» — управляющий ведёт табель с телефона, гл. бухгалтер видит сотрудников со ставками,
// роль без права ставок не видит даже по прямой ссылке. Данные кладутся командами домена прямо в erp_e2e.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const OFFICIAL = '[демо] Сотрудник официальный';
const UNOFFICIAL = '[демо] Сотрудник неофициальный';
const OTHER_POINT = '[демо] Сотрудник второй точки';
const NEWCOMER = '[демо] Новичок';
const SALARY = /60[\s  ]000/;
let password = '';
let ids: { official: string; other: string };

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { makePayrollWorld } = await import('../src/testkit/payrollWorld');
  const { submitEmployee } = await import('../src/domain/payroll');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const p = await makePayrollWorld(w);
  ids = { official: p.official, other: p.other };
  // Заявка управляющего ждёт проверки гл. бухгалтера.
  must(await submitEmployee(w.ctx.rest1, { idempotencyKey: randomUUID(), fullName: '[демо] Заявка управляющего', phone: '+7 900 000-00-09', position: 'Повар',
    employment: 'unofficial', locationId: w.loc.rest1, hireDate: '2026-12-01' }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('телефон: управляющий ведёт табель дня и видит, что день заполнен частично', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'табель ведут с телефона');
  await signIn(page, 'rest1', password);
  await page.goto('/l/timesheet');
  await expect(page.getByTestId('timesheet-row')).toHaveCount(2);
  await page.getByLabel(`${OFFICIAL}: Смены`).selectOption('1');
  await page.getByLabel(`${OFFICIAL}: Часы`).fill('8');
  await page.getByRole('button', { name: 'Сохранить день' }).click();
  await expect(page.getByText('День записан')).toBeVisible();
  await expect(page.getByText('Заполнен частично')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(`${OFFICIAL}: Часы`)).toHaveValue('8');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});

test('телефон: управляющий подаёт заявку на приём без ставки, она ждёт решения', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'заявку подают с телефона');
  await signIn(page, 'rest1', password);
  await page.goto('/l/staff/new');
  await expect(page.getByLabel('Сумма на руки')).toHaveCount(0);
  await page.getByLabel('ФИО').fill(NEWCOMER);
  await page.getByLabel('Должность').fill('Официант');
  await page.getByRole('button', { name: 'Отправить заявку' }).click();
  await page.waitForURL('**/l/staff');
  await expect(page.getByTestId('employee-list').getByText(NEWCOMER)).toBeVisible();
  await expect(page.getByText('Ждёт решения').first()).toBeVisible();
});

test('управляющий не видит ставок: ни в списке, ни в карточке, чужая точка закрыта по прямой ссылке', async ({ page }) => {
  await signIn(page, 'rest1', password);
  await page.goto('/l/staff');
  await expect(page.getByTestId('employee-list').getByText(OFFICIAL)).toBeVisible();
  await expect(page.getByText(OTHER_POINT)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(SALARY);
  await page.goto(`/employee/${ids.official}`);
  await expect(page.getByRole('heading', { name: OFFICIAL })).toBeVisible();
  await expect(page.getByTestId('employee-rate')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(SALARY);
  await page.goto(`/employee/${ids.other}`);
  await expect(page.getByText(OTHER_POINT)).toHaveCount(0);
});

test('компьютер: гл. бухгалтер видит сотрудников всех точек со ставками и проверяет заявку', async ({ page, isMobile }) => {
  test.skip(isMobile, 'рабочее место за столом');
  await signIn(page, 'chief', password);
  await page.goto('/a/payroll?tab=employees');
  const list = page.getByTestId('employee-list');
  await expect(list.getByText(OFFICIAL)).toBeVisible();
  await expect(list.getByText(OTHER_POINT)).toBeVisible();
  await expect(list).toContainText(SALARY);
  const request = page.getByTestId('employee-request').filter({ hasText: '[демо] Заявка управляющего' });
  await request.getByRole('button', { name: 'Проверить' }).click();
  await expect(request.getByText('Проверена')).toBeVisible();
  await page.goto(`/employee/${ids.official}`);
  await expect(page.getByTestId('employee-rate')).toContainText(SALARY);
  await page.goto('/a/payroll?tab=timesheet');
  await expect(page.getByRole('link', { name: 'Вчера' })).toBeVisible();
});

test('компьютер: загрузка из CSV сначала показывает ошибки строк, ничего не записывая', async ({ page, isMobile }) => {
  test.skip(isMobile, 'рабочее место за столом');
  await signIn(page, 'chief', password);
  await page.goto('/a/payroll/import');
  const header = 'fullName,phone,position,employment,location,citizenship,rateKind,rateAmount,hireDate';
  const csv = `${header}\n[демо] Строка с ошибкой,+7 900 000-00-10,Повар,непонятно,Нет такой точки,,,,2026-12-01\n`;
  await page.locator('input[type=file]').setInputFiles({ name: 'employees.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Проверить' }).click();
  await expect(page.getByTestId('import-errors')).toBeVisible();
  await expect(page.getByRole('button', { name: /Загрузить \d/ })).toHaveCount(0);
});
