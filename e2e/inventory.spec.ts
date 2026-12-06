import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import pg from 'pg';
import { resetE2eDb } from './support/db';

// Таск 10, половина B: инвентаризация склада и цеха (история 75, 78, §10) — начать на складе → посчитать часть → продолжить
// во втором браузере той же точки → завершить с недостачей → тревога inventory_shortage у админа; кнопки этой тревоги на /a/alerts
// (правило таска 03); первая инвентаризация свежей точки — «Начальные остатки» без тревоги.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 90_000 });

const ru = (ns: string) => JSON.parse(readFileSync(`messages/ru/${ns}.json`, 'utf8'));
const INV = ru('movement').inventory;
const ALERT = ru('alerts');
const SHORTAGE = ALERT.type.inventory_shortage as string;
let password = '';
let seed: { warehouseUserId: string; cexId: string };

/** Склад: «Начальные остатки» (рис 50, вода 12), затем две обычные с недостачей риса — тревоги для кнопок. Остаток риса к сценарию — 46. */
test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { startInventory, saveInventoryCounts, finishInventory } = await import('../src/domain/movement');
  const { registerAlertType } = await import('../src/domain/alerts');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  const { INVENTORY_SHORTAGE_ACTIONS, INVENTORY_SHORTAGE_FIELDS } = await import('../src/domain/movement/inventory-alert');
  // Сервер регистрирует виды сам; здесь — только чтобы raise в этом процессе знал вид (повтор строгий реестр отказал бы).
  if (!alertTypeDef('inventory_shortage')) {
    registerAlertType({ type: 'inventory_shortage', actions: INVENTORY_SHORTAGE_ACTIONS, fields: INVENTORY_SHORTAGE_FIELDS });
  }
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
    if (!r.ok) throw new Error(`seed: ${r.error.code} ${r.error.messageKey}`);
    return r.data;
  };
  const at = () => ({ ...w.ctx.warehouse, now: new Date() });
  const count = async (rice: number) => {
    const sheet = must(await startInventory(at(), { idempotencyKey: randomUUID() }));
    must(await saveInventoryCounts(at(), { inventoryId: sheet.inventoryId,
      counts: [{ productId: w.products.rice, qty: rice }, { productId: w.products.water, qty: 12 }] }));
    must(await finishInventory(at(), { inventoryId: sheet.inventoryId, blanks: 'block' }));
  };
  for (const rice of [50, 48, 46]) await count(rice);
  seed = { warehouseUserId: w.ctx.warehouse.actor.userId, cexId: w.loc.cex };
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

const line = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });
/** Ответ server action на /a/alerts — действие тревоги дошло до сервера. */
const actionDone = (page: Page) => page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/a/alerts') && r.ok());

/** Подпись кнопки по ключу next-intl ('movement.issue.title' → messages/ru/movement.json → issue.title). */
const label = (key: string): string => {
  const [ns, ...path] = key.split('.');
  return path.reduce<Record<string, unknown>>((node, part) => node[part] as Record<string, unknown>, ru(ns)) as unknown as string;
};
const POINTS = [['warehouse', 'warehouse'], ['cex', 'cex'], ['rest1', 'restaurant'], ['market', 'market']] as const;

test('телефон: на главной склада, цеха, ресторана и Маркета каждая кнопка операций нажимается и ведёт на свой маршрут', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'телефонное окно сотрудника (§18)');
  const { operationsFor } = await import('../src/app/l/operations');
  const { homePathOf } = await import('../src/app/l/homeLayout');
  // Ширина экрана телефона, а не window.innerWidth: мобильный Chrome раздвигает под широкую страницу и сам вьюпорт.
  const fitsScreen = async (who: string) =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${who}: страница шире экрана`).toBeLessThanOrEqual(page.viewportSize()!.width);
  for (const [login, type] of POINTS) {
    await signIn(page, login);
    // Цех мира — мясной (прежние цеха миграция сделала мясными); операции — только готовые и своего вида.
    const cexKind = type === 'cex' ? 'meat' as const : null;
    for (const op of operationsFor(type, cexKind)) {
      await page.goto('/l');
      await fitsScreen(login);
      const place = homePathOf(type, op.href, cexKind);
      if (place) {
        await page.getByTestId(`section-${place.tileId}`).tap();
        if (place.inSheet) await page.getByRole('dialog').getByRole('link', { name: label(place.entryLabelKey ?? op.labelKey), exact: true }).tap();
      } else if (op.href === '/l/requests/new' && (type === 'warehouse' || type === 'cex')) {
        // «Новая заявка» склада и цеха — главная кнопка списка «Заявки».
        await page.getByTestId('section-requests').tap();
        await page.waitForURL('**/l/requests');
        await page.getByRole('link', { name: ru('movement').request.newTitle, exact: true }).first().tap();
      } else {
        await page.locator('[data-tour="action-row"]').tap();
      }
      await page.waitForURL((url) => url.pathname + url.search === op.href);
    }
  }
  // На складе — две карточки «Спросили» (недостачи инвентаризаций № 2 и 3) теперь в «Задачах»: длинная ссылка на документ не должна расширять страницу.
  await signIn(page, 'warehouse');
  await page.goto('/tasks');
  await expect(page.getByRole('article', { name: SHORTAGE })).toHaveCount(2);
  await fitsScreen('warehouse /tasks');
});

test('история 75: склад начинает → считает часть → второе устройство продолжает и завершает с недостачей → тревога у админа', async ({ page, browser }) => {
  await signIn(page, 'warehouse');
  await page.goto('/l');
  // Настоящее нажатие плитки «Инвентаризация» на главной склада — и на телефоне.
  await page.getByTestId('section-inventory').click();
  await page.waitForURL('**/l/inventory');
  await page.getByRole('button', { name: INV.ui.start }).click();
  await expect(page.getByRole('heading', { name: new RegExp(INV.ui.sheetTitle.replace('{number}', '\\d+')) })).toBeVisible();
  // Лист без цифр учёта: остаток риса (46) и воды (12) не виден.
  await expect(page.locator('main')).not.toContainText('46');
  await expect(page.locator('main')).not.toContainText('12');
  await line(page, 'Рис').locator('input[name="count-1"]').fill('40');
  await page.keyboard.press('Tab');
  await expect(line(page, 'Рис').getByText(INV.ui.save.saved)).toBeVisible();

  const other = await browser.newContext({ baseURL: test.info().project.use.baseURL ?? 'http://localhost:3100' });
  try {
    const second = await other.newPage();
    await signIn(second, 'warehouse');
    await second.goto('/l/inventory');
    await expect(second.locator('input[name="count-1"]')).toHaveValue('40');
    await second.locator('input[name="count-0"]').fill('12');
    await second.keyboard.press('Tab');
    await expect(line(second, 'Вода').getByText(INV.ui.save.saved)).toBeVisible();
    await second.getByRole('button', { name: INV.ui.finish }).click();
    const dialog = second.getByRole('dialog');
    await expect(dialog).toContainText(INV.ui.confirm.allCounted);
    await dialog.getByRole('button', { name: INV.ui.confirm.finish }).click();
    await expect(second.getByRole('status').filter({ hasText: INV.ui.result.diff.replace('{count}', '1') })).toBeVisible();
    await expect(second.locator('[data-tone="bad"]')).toHaveCount(1);
    await expect(second.locator('[data-tone="bad"]')).toContainText('Рис');
    await expect(second.getByText(INV.ui.result.alertRaised)).toBeVisible();
  } finally {
    await other.close();
  }

  await signIn(page, 'admin');
  await page.goto('/a/alerts?type=inventory_shortage');
  await expect(page.getByRole('article', { name: SHORTAGE })).toHaveCount(3);
});

test('кнопки inventory_shortage на /a/alerts: «Списать», «Вина сотрудника» с выбором, «Принято»', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/a/alerts?type=inventory_shortage');
  const cards = page.getByRole('article', { name: SHORTAGE });
  await expect(cards).toHaveCount(3);

  let done = actionDone(page);
  await cards.first().getByRole('button', { name: ALERT.action.write_off }).click();
  await done;
  await page.reload();
  await expect(cards).toHaveCount(2);

  const fault = cards.first();
  await fault.getByRole('button', { name: ALERT.action.employee_fault }).first().click();
  // По умолчанию выбран ответственный — приёмщик, который проводил инвентаризацию; выбор можно сменить.
  await expect(fault.locator('select')).toHaveValue(seed.warehouseUserId);
  await fault.locator('select').selectOption(seed.warehouseUserId);
  done = actionDone(page);
  await fault.getByRole('button', { name: ALERT.action.employee_fault }).last().click();
  await done;
  await page.reload();
  await expect(cards).toHaveCount(1);

  done = actionDone(page);
  await cards.first().getByRole('button', { name: ALERT.action.accepted }).click();
  await done;
  await page.reload();
  await expect(cards).toHaveCount(0);

  await page.goto('/a/alerts?status=resolved&type=inventory_shortage');
  const resolved = page.getByRole('article', { name: SHORTAGE });
  await expect(resolved).toHaveCount(3);
  for (const action of ['write_off', 'employee_fault', 'accepted']) {
    await expect(resolved.filter({ hasText: ALERT.action[action] as string })).toHaveCount(1);
  }
});

test('история 78: первая инвентаризация свежего цеха — «Начальные остатки», тревоги нет', async ({ page }) => {
  await signIn(page, 'cex');
  await page.goto('/l/inventory');
  await page.getByRole('button', { name: INV.ui.start }).click();
  await expect(page.getByText(INV.ui.openingHint)).toBeVisible();
  await expect(page.getByText(INV.ui.emptySheet)).toBeVisible();
  await page.getByRole('button', { name: INV.ui.addProduct }).click();
  await page.locator('input[type="search"]').fill('Баранина');
  await page.getByRole('button', { name: 'Баранина' }).click();
  await page.locator('input[name="count-0"]').fill('30');
  await page.keyboard.press('Tab');
  await expect(line(page, 'Баранина').getByText(INV.ui.save.saved)).toBeVisible();
  await page.getByRole('button', { name: INV.ui.finish }).click();
  await page.getByRole('dialog').getByRole('button', { name: INV.ui.confirm.finish }).click();
  await expect(page.getByRole('status').filter({ hasText: INV.ui.result.opening })).toBeVisible();
  await expect(page.locator('[data-tone="bad"]')).toHaveCount(0);

  const client = new pg.Client({ connectionString: process.env.DATABASE_URL_E2E });
  await client.connect();
  try {
    const { rows } = await client.query<{ n: number }>(
      "select count(*)::int as n from alerts where type = 'inventory_shortage' and location_id = $1", [seed.cexId]);
    expect(rows[0].n).toBe(0);
  } finally {
    await client.end();
  }
});
