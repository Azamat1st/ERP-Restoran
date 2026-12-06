import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { localDate, must, signIn } from './support/ui';
import type { World } from '../src/testkit';

// Таск 21 (R51, D15, D16): прибыль сети за месяц, доли учредителей с месяца, выплачено «за этот месяц», осталось;
// до долей — поровну с меткой; выплата с полем «За месяц». Ревью 20: «Общесетевые» под прогнозом — на горизонт прогноза (14 / 30).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const FLOW = '/a/money/flow';
const INCOME = 100_000_000; // 1 000 000 ₽ прочего дохода ресторана в прошлом месяце — прибыль сети
const NETWORK_TITLE = 'Аренда офиса сети';
const SHARES_DEFAULT = 'Доли не заданы — прибыль делится поровну между учредителями';
const money = (rub: string) => new RegExp(rub.split(' ').join('[\\s\\u00a0\\u202f]?'));

/** `YYYY-MM` на `back` месяцев раньше месяца даты `YYYY-MM-DD`. */
const monthBack = (day: string, back: number): string => {
  const [y, m] = day.split('-').map(Number);
  const total = y * 12 + (m - 1) - back;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};
const plusDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let password = '';
let rest1 = '';
let prevMonth = '';
let olderMonth = '';
let thisMonth = '';
let world: World | null = null;

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD, WORLD_TIMEZONE, MONEY_WORLD_LEGAL_ENTITY_IDS: LE } = await import('../src/testkit');
  const { ensurePlace, postMoneyMovements, postOpeningBalance } = await import('../src/domain/money');
  const { createPlannedPayment } = await import('../src/domain/money/founders');
  const { withTx } = await import('../src/domain/platform');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  world = w;
  rest1 = w.loc.rest1;
  const today = localDate(WORLD_TIMEZONE);
  prevMonth = monthBack(today, 1);
  olderMonth = monthBack(today, 2);
  thisMonth = monthBack(today, 0);
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: 500_000_000 }));
  await withTx(async (tx) => {
    const placeId = await ensurePlace(tx, { kind: 'main_cash' }, w.ctx.chief.now);
    await postMoneyMovements(tx, w.ctx.chief, { source: { kind: 'doc', id: randomUUID() }, revision: 1,
      lines: [{ placeId, flow: 'other_income', amountDelta: INCOME, locationId: rest1, businessDate: `${prevMonth}-15` }] });
  });
  // Общесетевой платёж через 20 дней: в горизонт 30 дней входит, в 14 — нет.
  must(await createPlannedPayment(w.ctx.chief, { idempotencyKey: randomUUID(), direction: 'out', dueDate: plusDays(today, 20), amount: 2_000_000,
    legalEntityId: LE.ip1, title: NETWORK_TITLE, locationId: null }));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const row = (page: Page, name: string) => page.getByTestId(`profit-row-${name}`);

test('до установки долей — поровну с меткой «доли не заданы»; прибыль сети за прошлый месяц', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto(`${FLOW}?tab=profit`);
  await expect(page.getByTestId('profit-month')).toHaveValue(prevMonth);
  await expect(page.getByTestId('kpi-profit')).toContainText(money('1 000 000'));
  await expect(page.getByTestId('shares-note')).toHaveText(SHARES_DEFAULT);
  await expect(row(page, 'Админ 1')).toContainText(/Доля 50\s%/);
  await expect(row(page, 'Админ 1')).toContainText(money('500 000'));
  await expect(row(page, 'Админ 2')).toContainText(/Доля 50\s%/);
});

test('учредитель задаёт доли 60/40 с прошлого месяца; карточки показывают долю и остаток', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto(`${FLOW}?tab=profit`);
  await page.getByTestId('edit-shares').click();
  const form = page.getByTestId('shares-form');
  await form.getByLabel('Админ 1, %').fill('60');
  await form.getByLabel('Админ 2, %').fill('40');
  await expect(form.getByLabel('С месяца')).toHaveValue(prevMonth);
  await form.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByTestId('shares-note')).toContainText('Доли действуют с месяца', { timeout: 30_000 });
  await expect(row(page, 'Админ 1')).toContainText(/Доля 60\s%/);
  await expect(row(page, 'Админ 1')).toContainText(money('600 000'));
  await expect(row(page, 'Админ 1')).toContainText('Осталось');
  await expect(row(page, 'Админ 2')).toContainText(/Доля 40\s%/);
  await expect(row(page, 'Админ 2')).toContainText(money('400 000'));
});

const payoutCard = (page: Page, payee: string) => page.getByTestId('founders-list').locator('[data-testid^="payout-"][data-status]').filter({ hasText: payee });

/** Гл. бухгалтер создаёт выплату ниже порога; `month` — значение поля «За месяц» (без него — умолчание формы). */
async function createPayout(page: Page, payee: string, amount: string, month?: string) {
  const form = page.getByTestId('payout-form');
  await expect(form.getByLabel('За месяц')).toHaveValue(prevMonth);
  await form.getByLabel('Кому').selectOption({ label: payee });
  await form.getByLabel('Сумма').fill(amount);
  if (month) await form.getByLabel('За месяц').fill(month);
  await form.getByRole('button', { name: 'Создать выплату' }).click();
  await expect(payoutCard(page, payee)).toContainText('Ждёт подписи', { timeout: 30_000 });
}

/** Подпись другого учредителя (получатель свою не подтверждает). */
async function confirmPayout(page: Page, signer: string, payee: string) {
  await signIn(page, signer, password);
  await page.goto(`${FLOW}?tab=payouts`);
  await payoutCard(page, payee).getByRole('button', { name: 'Подтвердить' }).click();
  await expect(payoutCard(page, payee)).toHaveAttribute('data-status', 'done', { timeout: 30_000 });
}

test('выплата учредителю с полем «За месяц» входит в «выплачено» выбранного месяца', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(`${FLOW}?tab=payouts`);
  await createPayout(page, 'Админ 1', '100000');
  await createPayout(page, 'Админ 2', '50000', olderMonth);
  await confirmPayout(page, 'admin2', 'Админ 1');
  await confirmPayout(page, 'admin', 'Админ 2');

  await page.goto(`${FLOW}?tab=profit`);
  await expect(row(page, 'Админ 1')).toContainText(new RegExp(`выплачено ${money('100 000').source}`));
  await expect(row(page, 'Админ 1')).toContainText(money('500 000'));
  await expect(row(page, 'Админ 2')).toContainText('выплачено 0');
});

test('гл. бухгалтер видит прибыль без «Изменить доли»; месяц до установки — поровну, выплата за тот месяц — в нём', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(`${FLOW}?tab=profit`);
  await expect(page.getByTestId('profit-tab')).toBeVisible();
  await expect(row(page, 'Админ 1')).toContainText(/Доля 60\s%/);
  await expect(page.getByTestId('edit-shares')).toHaveCount(0);
  await page.goto(`${FLOW}?tab=profit&month=${olderMonth}`);
  await expect(page.getByTestId('shares-note')).toHaveText(SHARES_DEFAULT);
  await expect(row(page, 'Админ 1')).toContainText(/Доля 50\s%/);
  await expect(row(page, 'Админ 1')).toContainText('выплачено 0');
  await expect(row(page, 'Админ 2')).toContainText(new RegExp(`выплачено ${money('50 000').source}`));
  await expect(row(page, 'Админ 2')).toContainText('Переплата');
});

test('«Общесетевые» под прогнозом точки — на горизонт прогноза: 14 дней без платежа через 20 дней, 30 — с ним', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(`${FLOW}?tab=planned&location=${rest1}&days=14`);
  await expect(page.getByTestId('planned-network')).toContainText('Общесетевые на 14 дней');
  await expect(page.getByTestId('planned-network')).not.toContainText(NETWORK_TITLE);
  await page.goto(`${FLOW}?tab=planned&location=${rest1}&days=30`);
  await expect(page.getByTestId('planned-network')).toContainText('Общесетевые на 30 дней');
  await expect(page.getByTestId('planned-network')).toContainText(NETWORK_TITLE);
});

test('вкладка «Прибыль» не шире экрана 360 px', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`${FLOW}?tab=profit`);
  await expect(page.getByTestId('profit-tab')).toBeVisible();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(wide, 'вкладка «Прибыль» шире экрана').toBe(false);
});

test('сменился состав учредителей: лист — нынешние (новому пусто), с месяца после оплаченного; выплата отключённому — «вне долей»', async ({ page }) => {
  const { createUser, setUserActive } = await import('../src/domain/identity');
  const admin = world!.ctx.admin;
  must(await setUserActive(admin, { userId: world!.ctx.admin2.actor.userId, active: false }));
  must(await createUser(admin, { idempotencyKey: randomUUID(), fullName: 'Админ 3', login: 'admin3', role: 'admin', locationId: null, locale: 'ru', tempPassword: password }));
  await signIn(page, 'admin', password);
  await page.goto(`${FLOW}?tab=profit`);
  await page.getByTestId('edit-shares').click();
  const form = page.getByTestId('shares-form');
  await expect(form.getByLabel('Админ 1, %')).toHaveValue('60');
  await expect(form.getByLabel('Админ 3, %')).toHaveValue('');
  await expect(form.getByLabel('Админ 2, %')).toHaveCount(0);
  await expect(form.getByLabel('С месяца')).toHaveValue(thisMonth);
  await form.getByLabel('Админ 3, %').fill('40');
  await form.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByTestId('shares-form')).toBeHidden({ timeout: 30_000 });
  await page.goto(`${FLOW}?tab=profit&month=${thisMonth}`);
  await expect(row(page, 'Админ 3')).toContainText(/Доля 40\s%/);
  await page.goto(`${FLOW}?tab=profit&month=${olderMonth}`);
  await expect(page.getByTestId('shares-note')).toHaveText(SHARES_DEFAULT);
  await expect(row(page, 'Админ 3')).toContainText(/Доля 50\s%/);
  await expect(page.getByTestId('profit-outside-Админ 2')).toContainText('Вне долей');
  await expect(page.getByTestId('profit-outside-Админ 2')).toContainText(money('50 000'));
});
