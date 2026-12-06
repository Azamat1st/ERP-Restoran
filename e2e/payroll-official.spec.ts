import { expect, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 28 (M-79, M-100): бух. по ИП загружает файл-заготовку 1С (данные ненастоящие), ведомость показывает «на карту» из файла,
// несопоставленная строка ждёт «разобрать», реестр выплат берёт только сопоставленных. Данные — доменными функциями.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

let password = '';

async function sampleFile(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('1С');
  ws.addRow(['ФИО', 'ИНН сотрудника', 'На карту', 'НДФЛ', 'Взносы']);
  ws.addRow(['[демо] Сотрудник официальный', '', '8000,00', '1200,00', '2400,00']);
  ws.addRow(['[демо] Неизвестный Человек', '', '5000,00', '', '']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { makePayrollWorld } = await import('../src/testkit/payrollWorld');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  await makePayrollWorld(await makeWorld());
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('официальная часть из 1С: загрузка, «разобрать», ведомость и реестр выплат', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.goto('/ip/payroll?tab=upload&month=2026-12');
  await page.getByTestId('official-file').setInputFiles({ name: 'zp.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await sampleFile() });
  await page.getByTestId('official-send').click();
  await expect(page.getByTestId('official-done')).toContainText('Загружено строк: 2. Сопоставлено: 1. Нужно разобрать: 1.');
  await expect(page.getByTestId('official-unmatched')).toContainText('[демо] Неизвестный Человек');

  await page.goto('/ip/payroll?tab=sheet&month=2026-12');
  await expect(page.getByTestId('official-card').first()).toContainText('8 000');

  await page.goto('/ip/payroll?tab=register&month=2026-12');
  await expect(page.getByTestId('official-unmatched-count')).toContainText('Строк без сотрудника: 1');
  await expect(page.getByText('[демо] Сотрудник официальный').locator('visible=true').first()).toBeVisible();
  await expect(page.getByText('[демо] Неизвестный Человек')).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('ошибки строк файла — понятным списком, бухгалтер не видит наличную часть', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.goto('/ip/payroll?tab=upload&month=2026-12');
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('1С');
  ws.addRow(['ФИО', 'ИНН сотрудника', 'На карту', 'НДФЛ', 'Взносы']); ws.addRow(['', '12', 'abc', '', '']);
  await page.getByTestId('official-file').setInputFiles({ name: 'bad.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await wb.xlsx.writeBuffer()) });
  await page.getByTestId('official-send').click();
  await expect(page.getByTestId('official-errors')).toContainText('Не указано ФИО.');
  await expect(page.getByTestId('official-errors')).toContainText('Сумма записана неверно.');
  await page.goto('/ip/payroll?tab=sheet&month=2026-12');
  await expect(page.getByText('Наличными')).toHaveCount(0);
});

async function bookOf(rows: string[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('1С');
  ws.addRow(['ФИО', 'ИНН сотрудника', 'На карту', 'НДФЛ', 'Взносы']); rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

test('две строки одного сотрудника — предупреждение; после выплаты бухгалтер по ИП файл не заменит', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.goto('/ip/payroll?tab=upload&month=2026-12');
  await page.getByTestId('official-file').setInputFiles({ name: 'dup.xlsx', mimeType: XLSX, buffer: await bookOf([['[демо] Сотрудник официальный', '', '3000,00', '', ''], ['[демо] Сотрудник официальный', '', '2000,00', '', '']]) });
  await page.getByTestId('official-send').click();
  await expect(page.getByTestId('official-duplicates')).toContainText('[демо] Сотрудник официальный');

  const { getDb } = await import('../src/db/client');
  const { employees, payrollPayouts } = await import('../src/db/schema');
  const db = getDb();
  const emp = (await db.select().from(employees)).find((e) => e.fullName === '[демо] Сотрудник официальный')!;
  await db.insert(payrollPayouts).values({ employeeId: emp.id, month: '2026-12', channel: 'cash', amount: 100_000, status: 'active', createdAt: new Date() });

  await page.goto('/ip/payroll?tab=upload&month=2026-12');
  await page.getByTestId('official-file').setInputFiles({ name: 'new.xlsx', mimeType: XLSX, buffer: await bookOf([['[демо] Сотрудник официальный', '', '1000,00', '', '']]) });
  await page.getByTestId('official-send').click();
  await expect(page.getByText('Заменить файл может только главный бухгалтер')).toBeVisible();
});
