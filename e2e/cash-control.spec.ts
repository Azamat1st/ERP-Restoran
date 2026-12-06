import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, signIn } from './support/ui';

// Таск 15: контроль отчёта дня — гл. бухгалтер ставит «Проверен» и просит правку, управляющий исправляет, печать A4, «Журнал отчётов»
// с областью точки, внезапная «Проверка» учредителя. Отчёт сдан доменными функциями прямо в erp_e2e (вчерашний день по поясу бизнеса).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const C = msg('ru', 'cashctl');
const NAV = msg('ru', 'nav');
let password = '';
let reportId = '';
let pointName = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD, fakePhoto } = await import('../src/testkit');
  const { REST_WORKER_PIN } = await import('../src/testkit/moneyWorld');
  const { makePayrollWorld } = await import('../src/testkit/payrollWorld');
  const { getDb } = await import('../src/db/client');
  const { cardTerminals, cashRegisters, dailyReports, deliveryAggregators, locations } = await import('../src/db/schema');
  const { countShiftClose, openShift, submitShift, addDays } = await import('../src/domain/cash');
  const { getSettings } = await import('../src/domain/catalog');
  const { localDateIn } = await import('../src/domain/platform');
  const { eq } = await import('drizzle-orm');
  const { randomUUID } = await import('node:crypto');
  // сдача смены поднимает тревоги в процессе Playwright: регистрируем только недостающие виды (другие спеки уже регистрируют свои)
  const { alertTypeDef, registerAlertType } = await import('../src/domain/alerts/registry');
  for (const type of ['shift_gap', 'z_report_gap', 'cash_discrepancy', 'report_overdue'] as const) if (!alertTypeDef(type)) registerAlertType({ type, actions: [], fields: [] });
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  await makePayrollWorld(w);
  const db = getDb();
  await db.update(locations).set({ hasCashRegister: true }).where(eq(locations.id, w.loc.rest1));
  const [{ id: reg }] = await db.select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.locationId, w.loc.rest1));
  const [{ id: term }] = await db.select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.locationId, w.loc.rest1));
  const [{ id: agg }] = await db.select({ id: deliveryAggregators.id }).from(deliveryAggregators);
  const photo = await fakePhoto(w.ctx.rest1, { purpose: 'z_report' });
  const date = addDays(localDateIn(new Date(), (await getSettings()).timezone), -1);
  const lines = [
    { kind: 'revenue_cash' as const, registerId: reg, amount: 50_000_00, zNumber: 41, checks: 120, cumulativeTotal: 9_000_000_00, photoFileId: photo },
    { kind: 'revenue_card' as const, terminalId: term, amount: 100_000_00 },
    { kind: 'revenue_delivery' as const, aggregatorId: agg, amount: 20_000_00 },
  ];
  const opened = 10_000_00;
  const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T => { if (!r.ok) throw new Error(r.error.code); return r.data; };
  const { shiftId } = must(await openShift(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, kind: 'single', openedCount: opened, businessDate: date }));
  must(await countShiftClose(w.ctx.rest1, { shiftId, closingCount: opened + 50_000_00, lines, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
  must(await submitShift(w.ctx.rest1, { shiftId, submitKey: randomUUID(), lines }));
  [{ id: reportId }] = await db.select({ id: dailyReports.id }).from(dailyReports).where(eq(dailyReports.locationId, w.loc.rest1));
  [{ name: pointName }] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, w.loc.rest1));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const noHorizontalScroll = async (page: import('@playwright/test').Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test('гл. бухгалтер: вчерашний отчёт в списке, фото Z, «Проверен», «Попросить правку»', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto('/a/money/daily');
  await page.locator('a[href^="/money/report?"][href*="edit="]').locator('visible=true').first().click();
  await expect(page.getByTestId('daily-report')).toContainText(pointName);
  await expect(page.getByTestId('z-photo')).toBeVisible();
  await page.getByTestId('check-report').click();
  await expect(page.getByTestId('daily-report')).toContainText('Проверен');
  await expect(page.getByTestId('report-history')).toContainText(C.card.event.checked);
  await page.getByTestId('ask-fix').click();
  await page.locator('input[name="reason"]').fill('Не сходится карта');
  await page.getByRole('button', { name: C.card.send, exact: true }).click();
  await expect(page.getByTestId('report-history')).toContainText(C.card.event.fix_requested);
  await expect(page.getByTestId('check-report')).toBeVisible();
  await noHorizontalScroll(page);
});

test('управляющий исправляет сданный отчёт с причиной; печать A4', async ({ page }) => {
  await signIn(page, 'rest1', password);
  await page.goto(`/money/report/${reportId}`);
  await page.getByTestId(/^revise-open-/).click();
  await page.locator('input[name="line-1"]').fill('990');
  await page.locator('input[name="reason"]').fill('Опечатка в сумме по карте');
  await page.getByTestId('revise-send').click();
  await expect(page.getByTestId('report-history')).toContainText('ревизия 2');
  await expect(page.getByTestId('report-history')).toContainText('Опечатка в сумме по карте');
  await page.goto(`/money/report/${reportId}/print`);
  await expect(page.getByText(C.print.title, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(C.print.handedOver)).toBeVisible();
  await expect(page.getByText(C.print.accepted)).toBeVisible();
});

test('«Журнал отчётов»: у сети и своей точки есть строка, у чужой точки — нет', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto('/a/money/report-log');
  await expect(page.getByText(pointName).locator('visible=true').first()).toBeVisible();
  await page.context().clearCookies();
  await signIn(page, 'rest2', password);
  await page.goto('/l/report-log');
  await expect(page.getByText(NAV.reportLog).locator('visible=true').first()).toBeVisible();
  await expect(page.getByText(pointName)).toHaveCount(0);
});

test('учредитель проводит внезапную «Проверку» кассы точки', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/money/daily');
  await page.locator('[data-testid="spot-check"] select[name="target"]').selectOption({ label: pointName });
  await page.locator('[data-testid="spot-check"] input[name="counted"]').fill('1000');
  await page.getByRole('button', { name: C.daily.spotRun }).click();
  await expect(page.getByTestId('spot-result')).toContainText('разница');
});
