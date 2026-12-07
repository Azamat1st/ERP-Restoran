import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 23 (M-53 – M-57): бух. по ИП загружает синтетическую выписку-заготовку (реквизиты ненастоящие, M.7), строка по правилу
// сразу «Разнесено», строка с найденной заявкой — «Предложено» и по «Подтвердить» гасит заявку. Данные — доменными функциями.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const PHONE_WIDTH = 360;
let password = '';
let requestId = '';
let accountNumber = '';

const statement = (account: string) => ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'Отправитель=Заготовка', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026',
  `РасчСчет=${account}`, 'НачальныйОстаток=100000.00', 'ВсегоПоступило=0.00', 'ВсегоСписано=17000.00', 'КонечныйОстаток=83000.00', 'КонецРасчСчет',
  ...[['1', '5000.00', 'ООО Мясо Заготовка', '7700000011', 'Оплата за мясо'], ['2', '12000.00', 'ООО Мука Заготовка', '7700000022', 'Оплата за муку']].flatMap(([n, amount, name, inn, purpose]) => [
    'СекцияДокумент=Платежное поручение', `Номер=${n}`, 'Дата=03.12.2026', `Сумма=${amount}`, `ПлательщикСчет=${account}`, 'ПлательщикИНН=0000000001', 'Плательщик1=ИП Заготовка',
    'ПолучательСчет=40702810000000000001', `ПолучательИНН=${inn}`, `Получатель1=${name}`, 'ДатаСписано=03.12.2026', `НазначениеПлатежа=${purpose}`, 'КонецДокумента']),
  'КонецФайла', ''].join('\r\n');

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD, MONEY_WORLD_LEGAL_ENTITY_IDS } = await import('../src/testkit');
  const { getDb } = await import('../src/db/client');
  const { bankAccounts, expenseArticles, paymentRequests } = await import('../src/db/schema');
  const { upsertBankRule } = await import('../src/domain/bank');
  const { eq } = await import('drizzle-orm');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const db = getDb();
  const [acc] = await db.select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
  accountNumber = acc.accountNumber;
  const [article] = await db.select().from(expenseArticles).limit(1);
  const rule = await upsertBankRule(w.ctx.chief, { idempotencyKey: randomUUID(), matchInn: '7700000011', flow: 'expense', articleId: article.id });
  if (!rule.ok) throw new Error(`seed rule: ${rule.error.code}`);
  const [req] = await db.insert(paymentRequests).values({ number: `Т-${randomUUID().slice(0, 6)}`, status: 'sent', payeeName: 'ООО Мука Заготовка', payeeInn: '7700000022', amount: 1_200_000,
    legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, articleId: article.id, purpose: 'Мука', dueDate: '2026-12-05', idempotencyKey: randomUUID(), authorUserId: w.ctx.chief.actor.userId,
    sentAt: w.ctx.chief.now, createdAt: w.ctx.chief.now }).returning();
  requestId = req.id;
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('загрузка выписки: правило разносит строку, найденная заявка — «Предложено», подтверждение гасит заявку', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.setViewportSize({ width: PHONE_WIDTH, height: 800 });
  await page.goto('/ip/accounts');
  await page.getByTestId('bank-file').setInputFiles({ name: 'statement.txt', mimeType: 'text/plain', buffer: Buffer.from(statement(accountNumber), 'utf8') });
  await page.getByRole('button', { name: 'Загрузить', exact: true }).click();
  await expect(page.getByTestId('bank-upload-result')).toContainText('Добавлено строк: 2');
  await expect(page.getByText('Счета и выписки').first()).toBeVisible();
  // Период выписки и дата строки — датами для людей, без «2026-12-01».
  await page.goto('/ip/accounts');
  await expect(page.getByText('01.12.2026 — 07.12.2026')).toBeVisible();
  await expect(page.getByText(/\d{4}-\d{2}-\d{2}/)).toHaveCount(0);

  await page.goto('/ip/accounts?tab=lines');
  const suggested = page.getByTestId('bank-line-suggested');
  await expect(suggested).toHaveCount(1);
  await expect(suggested).toContainText('ООО Мука Заготовка · 03.12.2026');
  await expect(page.getByTestId('bank-lines')).not.toContainText(/\d{4}-\d{2}-\d{2}/);
  await expect(page.getByTestId('bank-line-to_sort')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await suggested.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(page.getByTestId('bank-line-suggested')).toHaveCount(0);
  await expect(page.getByText('Все строки разобраны')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const { getDb } = await import('../src/db/client');
  const { paymentRequests } = await import('../src/db/schema');
  const { eq } = await import('drizzle-orm');
  const [paid] = await getDb().select().from(paymentRequests).where(eq(paymentRequests.id, requestId));
  expect([paid.status, paid.paidLineId !== null]).toEqual(['paid', true]);
});

const secondStatement = (account: string) => ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'Отправитель=Заготовка', 'СекцияРасчСчет', 'ДатаНачала=15.12.2026', 'ДатаКонца=21.12.2026',
  `РасчСчет=${account}`, 'НачальныйОстаток=83000.00', 'ВсегоПоступило=0.00', 'ВсегоСписано=350.00', 'КонечныйОстаток=82650.00', 'КонецРасчСчет',
  ...[['11', '50.00', 'Банк Заготовка', '', 'Комиссия за обслуживание'], ['12', '300.00', 'ООО Прочее Заготовка', '7700000033', 'Оплата прочего']].flatMap(([n, amount, name, inn, purpose]) => [
    'СекцияДокумент=Платежное поручение', `Номер=${n}`, 'Дата=16.12.2026', `Сумма=${amount}`, `ПлательщикСчет=${account}`, 'ПлательщикИНН=0000000001', 'Плательщик1=ИП Заготовка',
    'ПолучательСчет=40702810000000000002', `ПолучательИНН=${inn}`, `Получатель1=${name}`, 'ДатаСписано=16.12.2026', `НазначениеПлатежа=${purpose}`, 'КонецДокумента']),
  'КонецФайла', ''].join('\r\n');

test('M-54, M-57: «Нет выписки за …» списком, комиссия относится к особой статье и не попадает в расходы, исключённая строка — с причиной и счётчиком', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.setViewportSize({ width: PHONE_WIDTH, height: 800 });
  await page.goto('/ip/accounts');
  await page.getByTestId('bank-file').setInputFiles({ name: 'statement2.txt', mimeType: 'text/plain', buffer: Buffer.from(secondStatement(accountNumber), 'utf8') });
  await page.getByRole('button', { name: 'Загрузить', exact: true }).click();
  await expect(page.getByTestId('bank-upload-result')).toContainText('Добавлено строк: 2');
  await expect(page.getByTestId('statement-gaps')).toContainText('08.12.2026 — 14.12.2026');

  await page.goto('/ip/accounts?tab=lines');
  const fee = page.getByTestId('bank-line-to_sort').filter({ hasText: 'Банк Заготовка' });
  await fee.getByTestId('line-kind').selectOption('bank_fee');
  await fee.getByTestId('line-post').click();
  await expect(page.getByTestId('bank-line-to_sort')).toHaveCount(1);

  const { getDb } = await import('../src/db/client');
  const { moneyMovements } = await import('../src/db/schema');
  const moves = await getDb().select().from(moneyMovements);
  expect(moves.filter((m) => m.flow === 'bank_fee').map((m) => m.amountDelta)).toEqual([-5000]);
  expect(moves.filter((m) => m.flow === 'expense' && m.amountDelta === -5000)).toHaveLength(0);

  await page.getByTestId('bank-line-to_sort').getByRole('button', { name: 'Исключить' }).click();
  await expect(page.getByText('Все строки разобраны')).toBeVisible();
  await page.goto('/ip/accounts?tab=lines&status=excluded');
  await expect(page.getByTestId('bank-line-excluded')).toContainText('Исключено вручную');
  await expect(page.getByRole('link', { name: /Исключено\s*1/ }).first()).toBeVisible();
  await page.goto('/ip/accounts?tab=lines&status=posted');
  await expect(page.getByTestId('bank-line-posted').filter({ hasText: 'Комиссия банка' })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('роль без банка получает 403 до чтения тела: даже слишком большой файл отвечает FORBIDDEN, а не «файл слишком большой»', async ({ page, baseURL }) => {
  await signIn(page, 'rest1', password);
  const res = await page.request.post('/api/bank/statements', { headers: { origin: baseURL! },
    multipart: { format: '1c', file: { name: 'big.txt', mimeType: 'text/plain', buffer: Buffer.alloc(9 * 1024 * 1024, 'a') } } });
  expect(res.status()).toBe(403);
  expect((await res.json()).error.code).toBe('FORBIDDEN');
});
