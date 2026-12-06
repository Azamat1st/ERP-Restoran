import { openHelp } from './support/ui';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';

// Таск 06 (§18 № 8): «Написать админу» → у админа «новое» → «принято» с ответом → автор видит ответ;
// на телефоне цеха — предложение «от работника» под его PIN. Экранов /l и /p ещё нет (таски 05, 07),
// поэтому кнопку проверяем на тех, что есть: «Профиль» и «Уведомления» (кнопку рисует Screen).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });

const BUTTON = 'Написать админу';
const SHEET = 'Предложение админу';
const SENT = 'Отправлено. Ответ появится в „Мои предложения“';
const IDEA = 'Добавьте кнопку «Повторить вчерашнюю заявку»';
const REPLY = 'Сделаем в следующей версии';
const WORKER_IDEA = 'Нужна крупная кнопка «Готово» на выдаче';
// Имена из testkit/world.ts.
const WORKER = 'Работник цеха 1';
const CEX_RECEIVER = 'Приёмщик цеха';
const STAFF_LOGINS = ['purchaser', 'warehouse', 'cex', 'rest1', 'market'];
let password = '';
let workerPin = '';
let secondWorkerPin = '';
const NOT_SENT = /не отправлено/i;

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  workerPin = w.workers.cexWorkers[0].pin;
  secondWorkerPin = w.workers.cexWorkers[1].pin;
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

async function openSheet(page: Page): Promise<Locator> {
  await (await openHelp(page)).getByRole('button', { name: BUTTON }).click();
  const sheet = page.getByRole('dialog', { name: SHEET });
  await expect(sheet).toBeVisible();
  return sheet;
}

const pressPin = async (sheet: Locator, pin: string) => {
  for (const digit of pin) await sheet.getByRole('button', { name: digit, exact: true }).click();
  await sheet.getByRole('button', { name: 'Подтвердить' }).click();
};

/** Сервер принимает отправку с этим текстом, но ответ до телефона не доходит (как при таймауте). Промис — «дошло до сервера». */
async function loseNextResponse(page: Page, marker: string): Promise<{ landed: Promise<void> }> {
  let landed: () => void = () => undefined;
  const done = new Promise<void>((resolve) => { landed = resolve; });
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST' || !request.headers()['next-action'] || !(request.postData() ?? '').includes(marker)) return route.fallback();
    await route.fetch();
    await route.abort('internetdisconnected');
    landed();
  });
  return { landed: done };   // в обёртке: async-функция иначе дождалась бы самого промиса
}

test('«Написать админу» — в листе «?» у каждого сотрудника на разных экранах, у админа — нет', async ({ page }) => {
  for (const login of STAFF_LOGINS) {
    await signIn(page, login);
    for (const path of ['/profile', '/tasks']) {
      await page.goto(path);
      await expect(page.locator('header').getByRole('button', { name: BUTTON }), `${login} ${path}: в шапке кнопки нет`).toHaveCount(0);
      await expect((await openHelp(page)).getByRole('button', { name: BUTTON }), `${login} ${path}`).toBeVisible();
      await page.keyboard.press('Escape');
    }
  }
  await signIn(page, 'admin');
  for (const path of ['/profile', '/tasks', '/a/suggestions']) {
    await page.goto(path);
    await expect(page.locator('header h1')).toBeVisible();
    await openHelp(page);
    await expect(page.getByRole('button', { name: BUTTON }), `admin ${path}`).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
  await page.goto('/profile');
  await expect(page.getByRole('link', { name: 'Мои предложения' })).toHaveCount(0);
});

test('сотрудник отправляет текст → у админа «новое» → «принято» с ответом → автор видит ответ; ссылки уведомлений', async ({ page }) => {
  await signIn(page, 'rest1');
  await page.goto('/profile');
  const sheet = await openSheet(page);
  await expect(sheet.getByText(/Экран: \/profile/)).toBeVisible();
  await expect(sheet.getByText('От кого')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Отправить' }).click();
  await expect(sheet.getByText('Текст — от 1 до 2000 символов')).toBeVisible();
  await sheet.getByLabel('Текст предложения').fill(IDEA);
  await sheet.getByRole('button', { name: 'Отправить' }).click();
  await expect(sheet.getByText(SENT)).toBeVisible();
  await sheet.getByRole('link', { name: 'Мои предложения' }).click();
  await page.waitForURL('**/profile/suggestions');
  await expect(page.getByTestId('my-suggestion').filter({ hasText: IDEA })).toContainText('Новое');

  await signIn(page, 'admin');
  await page.goto('/notifications');
  await page.getByRole('link', { name: /Новое предложение/ }).click();
  await page.waitForURL('**/a/suggestions');
  const card = page.getByTestId('suggestion-card').filter({ hasText: IDEA });
  await expect(card).toContainText('Новое');
  await expect(card).toContainText('Менеджер ресторана 1');
  // U.3.7, строка 36: админу — название экрана, без адреса.
  await expect(card).toContainText(/Экран: [^/\s]/);
  await expect(card).not.toContainText('/profile');
  await card.getByRole('radio', { name: 'Принято' }).check();
  await card.getByLabel('Ответ (до 500 символов)').fill(REPLY);
  await card.getByRole('button', { name: 'Сохранить' }).click();
  await expect(card.getByText('Сохранено')).toBeVisible();

  await signIn(page, 'rest1');
  await page.goto('/notifications');
  await page.getByRole('link', { name: /Статус предложения изменился/ }).click();
  await page.waitForURL('**/profile/suggestions');
  const mine = page.getByTestId('my-suggestion').filter({ hasText: IDEA });
  await expect(mine).toContainText('Принято');
  await expect(mine).toContainText(`Ответ админа: ${REPLY}`);
  await page.goto('/profile');
  await page.getByRole('link', { name: 'Мои предложения' }).click();
  await page.waitForURL('**/profile/suggestions');
  await expect(page.getByTestId('my-suggestion').filter({ hasText: IDEA })).toBeVisible();
});

test('цех: «От кого: сотрудник» → сотрудник → его PIN; у админа автор — работник и «записал: …»', async ({ page }) => {
  await signIn(page, 'cex');
  await page.goto('/notifications');
  const sheet = await openSheet(page);
  await sheet.getByRole('radio', { name: 'Сотрудник' }).check();
  await sheet.getByLabel('Выберите сотрудника').selectOption({ label: WORKER });
  await sheet.getByLabel('Текст предложения').fill(WORKER_IDEA);
  await sheet.getByRole('button', { name: 'Дальше — к сотруднику' }).click();
  await expect(sheet.getByText('Отправить от вашего имени?')).toBeVisible();
  await expect(sheet.getByText(`Сотрудник: ${WORKER}`)).toBeVisible();
  await expect(sheet.getByText(/Вы получаете/)).toHaveCount(0);
  await pressPin(sheet, '0000');
  await expect(sheet.getByText('Неверный PIN. Осталось попыток: 4')).toBeVisible();
  await pressPin(sheet, workerPin);
  await expect(sheet.getByText(SENT)).toBeVisible();

  await page.goto('/profile/suggestions');
  await expect(page.getByTestId('my-suggestion').filter({ hasText: WORKER_IDEA })).toContainText(`от ${WORKER}`);

  await signIn(page, 'admin');
  await page.goto('/a/suggestions');
  const card = page.getByTestId('suggestion-card').filter({ hasText: WORKER_IDEA });
  await expect(card).toContainText(`${WORKER} (сотрудник) · записал: ${CEX_RECEIVER}`);
  await expect(card).toContainText('Новое');

  await page.goto('/a/suggestions?cursor=broken');
  await expect(page.locator('main').getByRole('alert')).toContainText('Список не открылся — обновите страницу');
  await expect(page.getByText('Предложений нет')).toHaveCount(0);
});

test('общий телефон и без сети: чужой черновик не виден; «не отправлено» — текст остаётся; потерянный ответ и повтор после закрытия панели — ровно одно предложение', async ({ page }) => {
  const OFFLINE_IDEA = 'Покажите остаток рядом с товаром';
  await signIn(page, 'rest1');
  await page.goto('/profile');
  let sheet = await openSheet(page);
  await sheet.getByLabel('Текст предложения').fill('Черновик менеджера 1');
  await sheet.getByRole('button', { name: 'Закрыть' }).click();

  await signIn(page, 'rest2');   // тот же телефон, другой сотрудник
  await page.goto('/profile');
  sheet = await openSheet(page);
  await expect(sheet.getByLabel('Текст предложения')).toHaveValue('');
  await sheet.getByLabel('Текст предложения').fill(OFFLINE_IDEA);
  await page.context().setOffline(true);
  await sheet.getByRole('button', { name: 'Отправить' }).click();
  await expect(sheet.getByText(NOT_SENT).first()).toBeVisible();
  await expect(sheet.getByLabel('Текст предложения')).toHaveValue(OFFLINE_IDEA);
  await page.context().setOffline(false);

  const { landed } = await loseNextResponse(page, OFFLINE_IDEA);
  await sheet.getByRole('button', { name: 'Отправить' }).click();
  await landed;
  await expect(sheet.getByText(NOT_SENT).first()).toBeVisible();
  await page.unrouteAll();
  await sheet.getByRole('button', { name: 'Закрыть' }).click();
  sheet = await openSheet(page);
  await expect(sheet.getByLabel('Текст предложения')).toHaveValue(OFFLINE_IDEA);
  await sheet.getByRole('button', { name: 'Отправить' }).click();
  await expect(sheet.getByText(SENT)).toBeVisible();
  await page.goto('/profile/suggestions');
  await expect(page.getByTestId('my-suggestion').filter({ hasText: OFFLINE_IDEA })).toHaveCount(1);
});

test('цех: смена отправителя «я» → «сотрудник» даёт новый ключ — доходят оба предложения', async ({ page }) => {
  const IDEA2 = 'Сделайте весы по умолчанию в килограммах';
  const SECOND_WORKER = 'Работник цеха 2';
  await signIn(page, 'cex');
  await page.goto('/profile');
  const sheet = await openSheet(page);
  await sheet.getByLabel('Текст предложения').fill(IDEA2);
  const { landed } = await loseNextResponse(page, IDEA2);
  await sheet.getByRole('button', { name: 'Отправить' }).click();
  await landed;
  await expect(sheet.getByText(NOT_SENT).first()).toBeVisible();
  await page.unrouteAll();
  await sheet.getByRole('radio', { name: 'Сотрудник' }).check();
  await sheet.getByLabel('Выберите сотрудника').selectOption({ label: SECOND_WORKER });
  await sheet.getByRole('button', { name: 'Дальше — к сотруднику' }).click();
  await pressPin(sheet, secondWorkerPin);
  await expect(sheet.getByText(SENT)).toBeVisible();
  await page.goto('/profile/suggestions');
  const rows = page.getByTestId('my-suggestion').filter({ hasText: IDEA2 });
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: `от ${SECOND_WORKER}` })).toHaveCount(1);
});

test('ответ потерян, текст изменён → новый ключ: новое предложение доходит, «Отправлено» без пропавшего текста не бывает', async ({ page }) => {
  const FIRST = 'Добавьте сортировку по поставщику';
  const EDITED = 'Добавьте сортировку по поставщику и по дате';
  await signIn(page, 'market');
  await page.goto('/profile');
  const sheet = await openSheet(page);
  await sheet.getByLabel('Текст предложения').fill(FIRST);
  const { landed } = await loseNextResponse(page, FIRST);
  await sheet.getByRole('button', { name: 'Отправить' }).click();
  await landed;
  await expect(sheet.getByText(NOT_SENT).first()).toBeVisible();
  await page.unrouteAll();
  await sheet.getByLabel('Текст предложения').fill(EDITED);
  await sheet.getByRole('button', { name: 'Отправить' }).click();
  await expect(sheet.getByText(SENT)).toBeVisible();
  await page.goto('/profile/suggestions');
  // Выбранное поведение: изменённый текст — отдельное предложение; первое дошло до сервера, поэтому у автора их два.
  await expect(page.getByTestId('my-suggestion').filter({ hasText: EDITED })).toHaveCount(1);
  await expect(page.getByTestId('my-suggestion')).toHaveCount(2);
});
