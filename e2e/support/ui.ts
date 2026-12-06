import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { expect, type Frame, type Locator, type Page } from '@playwright/test';

// Общие шаги сквозных сценариев таска 11 (день сети, «Работать за точку», язык, карта экранов). Старые спеки держат свои копии.

/** Словарь пространства имён как есть: `msg('ru', 'reports').col.product`. */
export const msg = (locale: 'ru' | 'uz', ns: string) => JSON.parse(readFileSync(`messages/${locale}/${ns}.json`, 'utf8'));

export function must<T>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`seed: ${r.error.code}`);
  return r.data;
}

/** Вход с чистыми cookies (язык до входа — по умолчанию русский). */
export async function signIn(page: Page, login: string, password: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

export async function pressPin(page: Page, pin: string, submitLabel: string) {
  for (const digit of pin) await page.getByRole('button', { name: digit, exact: true }).click();
  await page.getByRole('button', { name: submitLabel, exact: true }).click();
}

/** «Добавить товар» → поиск → выбор (листы приёмки, заявки, выдача, выпуск). */
export async function addProduct(page: Page, addLabel: string, name: string) {
  await page.getByRole('button', { name: addLabel }).click();
  await page.getByPlaceholder(/товар/i).fill(name);
  await page.getByRole('button', { name, exact: true }).click();
}

/** Настоящий JPEG, нарисованный браузером, — как снимок камеры. */
export async function cameraShot(page: Page): Promise<Buffer> {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    canvas.getContext('2d')!.fillRect(0, 0, 64, 64);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return Buffer.from(bytes);
}

/** Сегодня в поясе бизнеса — для фильтра «Период» в адресе отчёта (`period_from` / `period_to`). */
export const localDate = (timeZone: string, at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(at);

export const visibleText = (scope: Page | Locator, text: string | RegExp) =>
  scope.getByText(text, { exact: typeof text === 'string' }).filter({ visible: true }).first();

export type SheetRow = Record<string, string>;
/** Скачанный .xlsx: имя файла и строки под шапкой (шапка — первая строка, где есть все `headerLabels`). */
export async function downloadXlsx(page: Page, trigger: () => Promise<void>, headerLabels: string[]) {
  const [file] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await file.path());
  const cells = (row: ExcelJS.Row) => (row.values as unknown[]).slice(1).map((v) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? '' : String(v)));
  const all: string[][] = [];
  workbook.worksheets[0].eachRow({ includeEmpty: false }, (row) => all.push(cells(row)));
  const at = all.findIndex((r) => headerLabels.every((h) => r.includes(h)));
  expect(at, `шапка с колонками ${headerLabels.join(', ')}`).toBeGreaterThanOrEqual(0);
  const header = all[at];
  const rows: SheetRow[] = all.slice(at + 1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
  return { name: file.suggestedFilename(), header, rows };
}

/**
 * Счётчик экранов §13 («Не больше 3 экранов» после главной; шаги внутри одного маршрута — тоже экраны). Запускать на главной роли.
 * `step` — экран из карты, увиденный по своему признаку; `pages` — адреса, на которые браузер уходил с главной: каждый уход
 * должен быть одним из посчитанных экранов, иначе по пути спрятан лишний.
 */
export function trackScreens(page: Page) {
  const home = new URL(page.url()).pathname;
  const visited = new Set<string>();
  const onNav = (frame: Frame) => {
    if (frame !== page.mainFrame()) return;
    const url = new URL(frame.url());
    if (url.pathname !== home) visited.add(url.pathname + url.search);
  };
  page.on('framenavigated', onNav);
  const steps: string[] = [];
  return {
    step: async (name: string, sign: Locator) => {
      await expect(sign, `экран «${name}»`).toBeVisible();
      steps.push(name);
    },
    finish: () => {
      page.off('framenavigated', onNav);
      return { steps: [...steps], pages: [...visited] };
    },
  };
}

/** Выгрузка в Excel лежит в «⋯» над таблицей (кит D·Nur): открыть меню, нажать пункт. */
export const exportFrom = (page: Page, table: Locator, label: string, menu = 'Ещё действия') => async () => {
  await table.getByRole('button', { name: menu }).click();
  await page.getByRole('dialog').getByRole('button', { name: label }).click();
};

/** Колонки сверх карточки (телефон) и сверх семи (компьютер) лежат под «Подробнее»: раскрыть все строки таблицы. */
export const expandRows = async (table: Locator) => {
  const more = table.getByRole('button', { name: /^(Подробнее|Batafsil)$/ });
  // Подпись раскрытой строки меняется на «Свернуть» — следующая закрытая всегда первая.
  while ((await more.count()) > 0) await more.first().click();
};

/** «?» в шапке открывает лист справки; в нём — «Написать админу» (его в шапке больше нет). */
export const openHelp = async (page: Page) => {
  // Лист «?» остаётся открытым, пока на нём панель «Написать админу»: повторно не открываем.
  if ((await page.getByRole('dialog').count()) === 0) await page.locator('header [data-tour="help"]').click();
  return page.getByRole('dialog');
};

// Главная точки (таск 13): операции лежат на плитках и в листах выбора.
/** С главной точки: плитка `tileId`; если у неё лист выбора — пункт листа `entryLabel`. */
export async function tapTile(page: Page, tileId: string, entryLabel?: string) {
  await page.getByTestId(`section-${tileId}`).click();
  if (entryLabel) await page.getByRole('dialog').getByRole('link', { name: entryLabel, exact: true }).click();
}

/** Строка действия роли на главной: «Новая заявка» у ресторана, «Выпуск» у цеха, «Собрать заявку» у склада. */
export async function tapAction(page: Page) {
  await page.locator('[data-tour="action-row"]').click();
}

/** Список «Ждут приёмки» в «Задачах»: строка дела по номеру. */
export function awaitingRow(page: Page, number: number | string) {
  return page.getByRole('link', { name: new RegExp(`№ ${number}\\b`) });
}
