import { expect, test } from '@playwright/test';
import pg from 'pg';
import { resetE2eDb } from './support/db';

// Круг 3, R54 и R55 (решения 10.1–10.3): на первом запуске пояс — Europe/Moscow, а не пояс браузера;
// «Названия сети» подставляет девять настоящих точек из брифа без метки «временное название», цеха — со своими видами.
test.describe.configure({ mode: 'serial' });
// Пояс браузера — не Москва: поле всё равно заполнено поясом бизнеса по умолчанию.
test.use({ timezoneId: 'Asia/Tashkent' });
test.beforeAll(async () => {
  await resetE2eDb();
});

// Дословно из брифа заказчика (таск 23).
const NETWORK = ['Варшавское Шоссе', 'Симферопольское Шоссе', 'Домодедово', 'Ясенки', 'Лобачево', 'Маркет', 'Основной склад', 'Мясной цех', 'Производственный цех'];

async function query<T extends pg.QueryResultRow>(text: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL_E2E });
  await client.connect();
  try {
    return (await client.query<T>(text)).rows;
  } finally {
    await client.end();
  }
}

test('/setup: пояс Europe/Moscow, «Названия сети» → девять точек без метки, настройка сохраняет их', async ({ page }) => {
  await page.goto('/setup');
  await expect(page.getByLabel('Часовой пояс')).toHaveValue('Europe/Moscow');
  await expect(page.getByText('временное название').first()).toBeVisible(); // заготовки до кнопки

  await page.getByRole('button', { name: 'Названия сети' }).click();
  const names = page.locator('ul input');
  await expect(names).toHaveCount(9);
  expect(await names.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))).toEqual(NETWORK);
  await expect(page.getByText('временное название')).toHaveCount(0);
  await expect(page.getByText('Цех · мясной', { exact: true })).toBeVisible();
  await expect(page.getByText('Цех · производственный', { exact: true })).toBeVisible();

  await page.getByLabel('ФИО').fill('Первый Админ');
  await page.getByLabel('Логин').fill('boss');
  await page.getByLabel('Пароль').fill('boss-password-1');
  await page.getByRole('button', { name: 'Создать и войти' }).click();
  await expect(page).toHaveURL(/\/a\/directory\/users$/);

  const locs = await query<{ name: string; is_placeholder_name: boolean; cex_kind: string | null; has_cash_register: boolean }>(
    'SELECT name, is_placeholder_name, cex_kind, has_cash_register FROM locations');
  expect(locs.map((l) => l.name).sort()).toEqual([...NETWORK].sort());
  expect(locs.filter((l) => l.is_placeholder_name)).toEqual([]);
  expect(Object.fromEntries(locs.filter((l) => l.cex_kind).map((l) => [l.name, l.cex_kind]))).toEqual({ 'Мясной цех': 'meat', 'Производственный цех': 'production' });
  expect(locs.find((l) => l.name === 'Маркет')?.has_cash_register).toBe(false);
  const [settings] = await query<{ timezone: string }>('SELECT timezone FROM settings');
  expect(settings.timezone).toBe('Europe/Moscow');
});
