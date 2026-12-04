import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';

// §18: первый запуск → админ заводит закупщика, приёмщиков, менеджера и грузчика с PIN →
// менеджер входит, меняет временный пароль, переключает язык на узбекский; чужой экран — «Нет доступа».
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  await resetE2eDb();
});

const ADMIN = { login: 'boss', password: 'boss-password-1' };
const TEMP = 'temp-password-1';

async function openFold(page: Page, summary: string) {
  const fold = page.locator('details').filter({ has: page.locator('summary', { hasText: summary }) }).first();
  await fold.evaluate((el) => { (el as HTMLDetailsElement).open = true; });
  return fold;
}

async function createUser(page: Page, u: { fullName: string; login: string; role: string; location: string | null }) {
  const form = await openFold(page, 'Новый сотрудник');
  await form.getByLabel('ФИО').fill(u.fullName);
  await form.getByLabel('Логин').fill(u.login);
  await form.getByLabel('Роль', { exact: true }).selectOption({ label: u.role });
  await form.getByLabel('Точка').selectOption({ label: u.location ?? 'без точки' });
  await form.getByLabel('Временный пароль').fill(TEMP);
  await form.getByRole('button', { name: 'Добавить' }).click();
  await expect(page.getByTestId('table-users')).toContainText(u.login);
}

async function signIn(page: Page, login: string, password: string) {
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
}

test('первый запуск → люди → менеджер входит, меняет пароль, переключает язык', async ({ page, browser }) => {
  await page.goto('/a/directory/users');
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByLabel('ФИО').fill('Первый Админ');
  await page.getByLabel('Логин').fill(ADMIN.login);
  await page.getByLabel('Пароль').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Создать и войти' }).click();
  await expect(page).toHaveURL(/\/a\/directory\/users$/);

  await createUser(page, { fullName: 'Закупщик Тест', login: 'zakup1', role: 'Закупщик', location: null });
  await createUser(page, { fullName: 'Приёмщик Склада', login: 'sklad1', role: 'Приёмщик склада', location: 'Основной склад (Склад)' });
  await createUser(page, { fullName: 'Приёмщик Цеха', login: 'cex1', role: 'Приёмщик цеха', location: 'Мясной цех (Цех)' });
  await createUser(page, { fullName: 'Менеджер Тест', login: 'manager1', role: 'Менеджер точки', location: 'Ресторан 1 (Ресторан)' });

  await page.goto('/a/directory/workers');
  const worker = await openFold(page, 'Новый работник');
  await worker.getByLabel('ФИО').fill('Грузчик Тест');
  await worker.getByLabel('Точка').selectOption({ label: 'Основной склад' });
  await worker.getByLabel('PIN (4–6 цифр)').fill('1357');
  await worker.getByRole('button', { name: 'Добавить' }).click();
  await expect(page.getByTestId('table-workers')).toContainText('Грузчик Тест');

  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Система уже настроена' })).toBeVisible();

  const managerContext = await browser.newContext();
  const manager = await managerContext.newPage();
  await manager.goto('/login');
  await signIn(manager, 'manager1', TEMP);
  await expect(manager).toHaveURL(/\/password$/);
  await manager.goto('/profile');
  await expect(manager).toHaveURL(/\/password$/);
  await manager.getByLabel('Текущий (временный) пароль').fill(TEMP);
  await manager.getByLabel('Новый пароль', { exact: true }).fill('manager-own-pass');
  await manager.getByLabel('Новый пароль ещё раз').fill('manager-own-pass');
  await manager.getByRole('button', { name: 'Сохранить пароль' }).click();
  await expect(manager).not.toHaveURL(/\/password$/);

  await manager.goto('/a/directory/users');
  await expect(manager.getByRole('heading', { name: 'Нет доступа' })).toBeVisible();

  await manager.goto('/profile');
  await expect(manager.getByRole('heading', { name: 'Профиль' })).toBeVisible();
  await expect(manager.getByText('«Поделиться» → «На экран „Домой“»')).toBeVisible();
  await manager.getByRole('button', { name: 'Oʻzbekcha' }).click();
  await expect(manager.getByRole('heading', { name: 'Profil' })).toBeVisible();
  await managerContext.close();
});

test('без сессии — вход, затем возврат на тот же адрес; неверный пароль — общее сообщение', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/a/directory/workers');
  await expect(page).toHaveURL(/\/login\?next=%2Fa%2Fdirectory%2Fworkers$/);
  await signIn(page, ADMIN.login, 'wrong-password');
  await expect(page.getByText('Неверный логин или пароль')).toBeVisible();
  await signIn(page, ADMIN.login, ADMIN.password);
  await expect(page).toHaveURL(/\/a\/directory\/workers$/);
  await context.close();
});
