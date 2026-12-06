import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { downloadXlsx, exportFrom, msg, signIn, visibleText } from './support/ui';

// Таск 22 (R52): «Налоги и взносы с ФОТ» — гл. бухгалтер в отчётах, бухгалтер по ИП во вкладке «Налоги» на /ip/payroll только со своими ИП;
// выгрузка .xlsx отдаёт начислено, уплачено и остаток нарастающим итогом. Файлы 1С и уплата кладутся прямо в erp_e2e.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const REP = msg('ru', 'reports');
const PAY = msg('ru', 'payroll');
const IP1 = '[демо] ИП-1';
const IP3 = '[демо] ИП-3';
let password = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD, MONEY_WORLD_LEGAL_ENTITY_IDS: LE } = await import('../src/testkit');
  const { getDb } = await import('../src/db/client');
  const { bankAccounts, officialPayFiles, officialPayRows } = await import('../src/db/schema');
  const { ensurePlace, postMoneyMovements } = await import('../src/domain/money');
  const { withTx } = await import('../src/domain/platform');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const now = new Date();
  const db = getDb();
  // Ноябрь: ИП-1 начислено 100 + 200, ИП-3 — 400 + 500; строки без сотрудника тоже идут в налоги.
  for (const [le, ndfl, contributions] of [[LE.ip1, 100_00, 200_00], [LE.ip3, 400_00, 500_00]] as const) {
    const [file] = await db.insert(officialPayFiles).values({ legalEntityId: le, month: '2026-11', sha256: randomUUID(), rowsTotal: 1, authorUserId: w.ctx.chief.actor.userId, createdAt: now })
      .returning({ id: officialPayFiles.id });
    await db.insert(officialPayRows).values({ fileId: file.id, legalEntityId: le, month: '2026-11', rowNo: 2, fullName: 'Строка без сотрудника', cardAmount: 1_000_00, ndfl, contributions, createdAt: now });
  }
  // Декабрь: ИП-1 уплатило 300 со счёта видом «Налог ИП с ФОТ».
  const account = (await db.select().from(bankAccounts)).find((a) => a.legalEntityId === LE.ip1)!;
  const bank = await withTx((tx) => ensurePlace(tx, { kind: 'bank_account', refId: account.id, legalEntityId: LE.ip1 }, now));
  await withTx((tx) => postMoneyMovements(tx, { now }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true,
    lines: [{ placeId: bank, legalEntityId: LE.ip1, businessDate: '2026-12-03', amountDelta: -300_00, flow: 'tax_payroll' }] }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('гл. бухгалтер: отчёт в группе «Зарплата» — все ИП, остаток нарастающим итогом, выгрузка .xlsx', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto('/a/reports');
  await page.getByRole('link', { name: REP.title.payroll_taxes }).first().click();
  await expect(page).toHaveURL(/\/a\/reports\/payroll_taxes/);
  const table = page.getByTestId('table-payroll_taxes');
  await expect(visibleText(table, IP1).first()).toBeVisible();
  await expect(visibleText(table, IP3).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

  const file = await downloadXlsx(page, exportFrom(page, table, REP.table.export), [REP.col.legalEntity, REP.col.month, REP.col.accrued, REP.col.taxPaid, REP.col.toPay]);
  expect(file.name).toMatch(/\.xlsx$/);
  const row = (le: string, month: string) => file.rows.find((r) => r[REP.col.legalEntity] === le && r[REP.col.month] === month);
  expect([row(IP1, '11.2026')?.[REP.col.accrued], row(IP1, '11.2026')?.[REP.col.toPay]].map(Number)).toEqual([300, 300]);
  expect([row(IP1, '12.2026')?.[REP.col.taxPaid], row(IP1, '12.2026')?.[REP.col.toPay]].map(Number)).toEqual([300, 0]);
  expect(Number(row(IP3, '11.2026')?.[REP.col.toPay])).toBe(900);
});

test('бухгалтер по ИП: вкладка «Налоги» на /ip/payroll — свои ИП, чужого ИП нет', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.goto('/ip/payroll');
  await page.locator('[data-tour="taxes"]:visible').click();
  await expect(page).toHaveURL(/tab=taxes/);
  await expect(page.getByTestId('official-taxes-hint')).toHaveText(PAY.official.taxes.hint);
  const table = page.getByTestId('table-payroll_taxes');
  await expect(visibleText(table, IP1).first()).toBeVisible();
  await expect(table).not.toContainText(IP3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});
