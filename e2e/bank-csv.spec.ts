import { expect, test, type Page } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 17 (R46, D7, D8): бух. по ИП загружает выписку CSV (UTF-8, «;») и TSV (Windows-1251, таб), видит кодировку, разделитель и первые строки,
// сопоставляет колонки на экране; вторая выписка с теми же заголовками подставляет сопоставление и счёт сама; файл без нужных колонок — понятная ошибка.
// Файлы — ЗАГОТОВКИ: вымышленные выписки с пометкой [демо], реквизиты ненастоящие (образцов банков заказчика нет).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

let password = '';
let accountId = '';

const range = (from: string, to: string, base: number): [string, number][] => Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, i) => [String.fromCharCode(from.charCodeAt(0) + i), base + i]);
const CP1251: Record<string, number> = Object.fromEntries([...range('А', 'я', 0xc0), ['Ё', 0xa8], ['ё', 0xb8]]);
const cp1251 = (s: string) => Buffer.from([...s].map((ch) => CP1251[ch] ?? ch.charCodeAt(0)));

const CSV = ['Выписка по счёту [демо];;;;;;', 'Дата операции;Номер документа;Приход;Расход;Контрагент;ИНН контрагента;Назначение платежа',
  '03.12.2026;11;;5 000,00;ООО Мясо [демо];7700000011;"Оплата; мясо"', '04.12.2026;12;1 200,50;;ООО Покупатель [демо];7700000022;Оплата', 'Итого;;1 200,50;5 000,00;;;'].join('\r\n');
const TSV_HEAD = 'Дата\tОборот\tКонтрагент\tКомментарий';
const tsv = (...rows: string[]) => cp1251([TSV_HEAD, ...rows].join('\r\n'));

async function pick(page: Page, name: string, buffer: Buffer) {
  await page.getByTestId('bank-file').setInputFiles({ name, mimeType: 'text/plain', buffer });
}
const fitsScreen = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD, MONEY_WORLD_LEGAL_ENTITY_IDS } = await import('../src/testkit');
  const { getDb } = await import('../src/db/client');
  const { bankAccounts } = await import('../src/db/schema');
  const { eq } = await import('drizzle-orm');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  await makeWorld();
  const [acc] = await getDb().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
  accountId = acc.id;
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('CSV и TSV: предпросмотр, сопоставление колонок, повторная выписка подставляет сопоставление, файл без колонок — ошибка', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.goto('/ip/accounts');

  // CSV UTF-8 с «;»: колонки подобраны по словарю, итог пропущен.
  await pick(page, 'vypiska.csv', Buffer.from(CSV, 'utf8'));
  await expect(page.getByTestId('bank-table-format')).toHaveText('Кодировка: UTF-8 · Разделитель: точка с запятой');
  await page.getByTestId('bank-account').selectOption(accountId);
  const preview = page.getByTestId('bank-table-preview');
  await expect(preview).toContainText('ООО Мясо [демо]');
  await expect(preview).toContainText('ООО Покупатель [демо]');
  await expect(page.getByTestId('bank-table-skipped')).toContainText('1');
  expect(await fitsScreen(page)).toBe(true);
  await page.getByRole('button', { name: 'Загрузить', exact: true }).click();
  await expect(page.getByTestId('bank-upload-result')).toContainText('Добавлено строк: 2, уже были: 0. Пропущено строк (итоги и пустые): 1.');

  // TSV Windows-1251 с табом: «Оборот» словарь не знает — бухгалтер сам выбирает вид суммы и колонки.
  await page.goto('/ip/accounts');
  await pick(page, 'vypiska.tsv', tsv('01.12.2026\t-350,00\tБанк [демо]\tКомиссия', '02.12.2026\t+7 000,00\tООО Покупатель [демо]\tОплата по счёту'));
  await expect(page.getByTestId('bank-table-format')).toHaveText('Кодировка: Windows-1251 · Разделитель: табуляция');
  await page.getByTestId('bank-account').selectOption(accountId);
  await expect(page.getByTestId('bank-table-error')).toHaveText('Выберите колонки даты и суммы');
  await expect(page.getByRole('button', { name: 'Загрузить', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Сумма со знаком' }).click();
  await page.getByTestId('bank-col-amount').selectOption('1');
  await page.getByTestId('bank-col-purpose').selectOption('3');
  await expect(page.getByTestId('bank-table-preview')).toContainText('Комиссия');
  await expect(page.getByTestId('bank-table-preview')).toContainText('Банк [демо]');
  expect(await fitsScreen(page)).toBe(true);
  await page.getByRole('button', { name: 'Загрузить', exact: true }).click();
  await expect(page.getByTestId('bank-upload-result')).toContainText('Добавлено строк: 2');

  // Вторая выписка того же вида: счёт и сопоставление подставлены сами.
  await page.goto('/ip/accounts');
  await pick(page, 'vypiska-2.tsv', tsv('08.12.2026\t-90,00\tБанк [демо]\tКомиссия за декабрь'));
  await expect(page.getByTestId('bank-account')).toHaveValue(accountId);
  await expect(page.getByRole('button', { name: 'Сумма со знаком' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('bank-col-amount')).toHaveValue('1');
  await expect(page.getByTestId('bank-col-purpose')).toHaveValue('3');
  await expect(page.getByTestId('bank-table-preview')).toContainText('Комиссия за декабрь');
  await page.getByRole('button', { name: 'Загрузить', exact: true }).click();
  await expect(page.getByTestId('bank-upload-result')).toContainText('Добавлено строк: 1');

  // Файл без даты и суммы и файл, который не таблица: понятная ошибка, «Загрузить» недоступна, ничего не записано.
  await page.goto('/ip/accounts');
  await pick(page, 'bez-kolonok.csv', Buffer.from('Контрагент;ИНН;Назначение\r\nООО [демо];7700000011;Оплата', 'utf8'));
  await page.getByTestId('bank-account').selectOption(accountId);
  await expect(page.getByTestId('bank-table-error')).toHaveText('Выберите колонки даты и суммы');
  await expect(page.getByRole('button', { name: 'Загрузить', exact: true })).toBeDisabled();
  await pick(page, 'ne-tablica.csv', Buffer.from('просто текст\nбез колонок', 'utf8'));
  await expect(page.getByTestId('bank-table-error')).toContainText('Не удалось распознать таблицу');
  await expect(page.getByRole('button', { name: 'Загрузить', exact: true })).toBeDisabled();

  const { getDb } = await import('../src/db/client');
  const { bankStatements, bankLines } = await import('../src/db/schema');
  expect([(await getDb().select().from(bankStatements)).length, (await getDb().select().from(bankLines)).length]).toEqual([3, 5]);
});
