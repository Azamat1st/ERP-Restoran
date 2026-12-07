import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 18 (R47, D9–D11): закупщик вернул остаток подотчёта на счёт ИП, потом та же сумма пришла строкой выписки. Бух. по ИП на телефоне
// видит «Похоже на уже введённое», отмечает строку учтённой без второй проводки и возвращает её к разбору. Выписка — синтетическая
// заготовка (реквизиты ненастоящие, M.7); данные — доменными функциями.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const PHONE_WIDTH = 360;
let password = '';
let lineId = '';
let seed: { w: Awaited<ReturnType<typeof import('../src/testkit').makeWorld>>; account: { id: string; number: string; legalEntityId: string }; day: string } | null = null;

/** Поступление 4 000 ₽ на счёт `account` датой `ddmmyyyy` (возврат подотчёта); `out` — списание 2 500 ₽ (аренда). */
const statement = (account: string, ddmmyyyy: string, out = false) => ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'Отправитель=Заготовка', 'СекцияРасчСчет',
  `ДатаНачала=${ddmmyyyy}`, `ДатаКонца=${ddmmyyyy}`, `РасчСчет=${account}`, 'КонецРасчСчет',
  'СекцияДокумент=Платежное поручение', `Номер=${out ? 42 : 41}`, `Дата=${ddmmyyyy}`, `Сумма=${out ? '2500.00' : '4000.00'}`,
  ...(out ? [`ПлательщикСчет=${account}`, 'ПлательщикИНН=0000000001', 'Плательщик1=ИП Заготовка', 'ПолучательСчет=40702810000000000042', 'ПолучательИНН=770000000042',
    'Получатель1=ООО Аренда Заготовка', `ДатаСписано=${ddmmyyyy}`, 'НазначениеПлатежа=Аренда']
    : ['ПлательщикСчет=40817810000000000041', 'ПлательщикИНН=770000000041', 'Плательщик1=Закупщик Заготовка', `ПолучательСчет=${account}`, 'ПолучательИНН=0000000001',
      'Получатель1=ИП Заготовка', `ДатаПоступило=${ddmmyyyy}`, 'НазначениеПлатежа=Возврат остатка подотчёта']),
  'КонецДокумента', 'КонецФайла', ''].join('\r\n');

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD, MONEY_WORLD_LEGAL_ENTITY_IDS } = await import('../src/testkit');
  const { getDb } = await import('../src/db/client');
  const { bankAccounts, bankLines, moneyMovements } = await import('../src/db/schema');
  const { postOpeningBalance } = await import('../src/domain/money');
  const { confirmAdvanceReceived, confirmAdvanceReturn, issueAdvance, returnAdvanceRemainder } = await import('../src/domain/payables');
  const { uploadStatement } = await import('../src/domain/bank');
  const { eq } = await import('drizzle-orm');
  const must = <T>(r: { ok: true; data: T } | { ok: false }, what: string): T => { if (!r.ok) throw new Error(`seed ${what}: ${JSON.stringify(r)}`); return r.data; };
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const db = getDb();
  const [acc] = await db.select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'bank_account', refId: acc.id, legalEntityId: acc.legalEntityId }, amount: 10_000_000 }), 'opening');
  const adv = must(await issueAdvance(w.ctx.chief, { idempotencyKey: randomUUID(), purchaserUserId: w.ctx.purchaser.actor.userId, amount: 1_000_000, source: 'bank_account', bankAccountId: acc.id }), 'issue');
  must(await confirmAdvanceReceived(w.ctx.purchaser, { advanceId: adv.advanceId }), 'received');
  const back = must(await returnAdvanceRemainder(w.ctx.purchaser, { idempotencyKey: randomUUID(), advanceId: adv.advanceId, amount: 400_000 }), 'return');
  must(await confirmAdvanceReturn(w.ctx.chief, { advanceId: adv.advanceId }), 'confirm return');
  const [moved] = await db.select({ day: moneyMovements.businessDate }).from(moneyMovements).where(eq(moneyMovements.sourceId, back.docId as string)).limit(1);
  const [y, m, d] = (moved.day as string).split('-');
  must(await uploadStatement(w.ctx.chief, { bytes: new TextEncoder().encode(statement(acc.accountNumber, `${d}.${m}.${y}`)), format: '1c' }), 'statement');
  const [line] = await db.select({ id: bankLines.id }).from(bankLines).limit(1);
  lineId = line.id;
  seed = { w, account: { id: acc.id, number: acc.accountNumber, legalEntityId: acc.legalEntityId }, day: `${d}.${m}.${y}` };
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const noSideScroll = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('возврат подотчёта на счёт: «Похоже на уже введённое» → «Отметить учтённой» без второй проводки → «Вернуть к разбору»', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.setViewportSize({ width: PHONE_WIDTH, height: 800 });
  await page.goto('/ip/accounts?tab=lines');
  const line = page.getByTestId('bank-line-suggested');
  await expect(line).toHaveCount(1);
  await expect(line.getByTestId('recorded-hint')).toContainText('Похоже на уже введённое');
  await expect(line.getByTestId('recorded-candidate')).toContainText('Возврат подотчёта');
  await expect(line.getByTestId('line-confirm')).toHaveCount(0); // «Предложено» из-за похожего движения: подтверждать нечего
  expect(await noSideScroll(page)).toBe(true);

  await line.getByRole('button', { name: 'Отметить учтённой' }).click();
  await expect(page.getByTestId('bank-line-suggested')).toHaveCount(0);
  await page.goto('/ip/accounts?tab=lines&status=excluded');
  const excluded = page.getByTestId('bank-line-excluded');
  await expect(excluded).toContainText('Уже учтён в ERP');
  await expect(excluded.getByTestId('recorded-as')).toContainText('Совпало с: Возврат подотчёта');
  expect(await noSideScroll(page)).toBe(true);

  const { getDb } = await import('../src/db/client');
  const { moneyMovements } = await import('../src/db/schema');
  const { eq } = await import('drizzle-orm');
  expect(await getDb().select().from(moneyMovements).where(eq(moneyMovements.sourceId, lineId))).toEqual([]);

  await excluded.getByRole('button', { name: 'Вернуть к разбору' }).click();
  await expect(page.getByTestId('bank-line-excluded')).toHaveCount(0);
  await page.goto('/ip/accounts?tab=lines');
  const back = page.getByTestId('bank-line-to_sort');
  await expect(back).toContainText('Возвращено к разбору');
  await expect(back.getByTestId('recorded-hint')).toBeVisible();
});

test('запись в ERP отменили после «Уже учтён»: у строки предупреждение, в «Задачах» — «Вернуть строку к разбору»', async ({ page }) => {
  const { getDb } = await import('../src/db/client');
  const { bankLines, expenseArticles } = await import('../src/db/schema');
  const { createMoneyDoc, ensurePlace, transitionMoneyDoc } = await import('../src/domain/money');
  const { decideBankLine, listBankLines, uploadStatement } = await import('../src/domain/bank');
  const { withTx } = await import('../src/domain/platform');
  const { w, account, day } = seed!;
  const [article] = await getDb().select({ id: expenseArticles.id }).from(expenseArticles).limit(1);
  const doc = await withTx(async (tx) => {
    const fromPlaceId = await ensurePlace(tx, { kind: 'bank_account', refId: account.id, legalEntityId: account.legalEntityId }, w.ctx.chief.now);
    const created = await createMoneyDoc(tx, w.ctx.chief, { type: 'main_cash_issue', flow: 'expense', fromPlaceId, amount: 250_000, articleId: article.id,
      legalEntityId: account.legalEntityId, counterparty: 'ООО Аренда Заготовка', idempotencyKey: randomUUID() });
    await transitionMoneyDoc(tx, w.ctx.chief, { docId: created.id, to: 'done', allowOverdraft: true });
    return created;
  });
  const before = new Set((await getDb().select({ id: bankLines.id }).from(bankLines)).map((l) => l.id));
  const up = await uploadStatement(w.ctx.chief, { bytes: new TextEncoder().encode(statement(account.number, day, true)), format: '1c' });
  expect(up.ok).toBe(true);
  const rentLine = (await getDb().select({ id: bankLines.id }).from(bankLines)).find((l) => !before.has(l.id))!.id;
  const view = await listBankLines(w.ctx.ipacc);
  const candidate = view.ok ? view.data.find((l) => l.id === rentLine)?.recorded[0] : undefined;
  expect((await decideBankLine(w.ctx.ipacc, { lineId: rentLine, decision: 'recorded', movementId: candidate!.movementId })).ok).toBe(true);
  await withTx((tx) => transitionMoneyDoc(tx, w.ctx.chief, { docId: doc.id, to: 'cancelled', reason: 'ошибка ввода' }));

  await signIn(page, 'ipacc', password);
  await page.setViewportSize({ width: PHONE_WIDTH, height: 800 });
  await page.goto('/tasks');
  await expect(page.getByText('Вернуть строку к разбору')).toBeVisible();
  await page.goto('/ip/accounts?tab=lines&status=excluded');
  const excluded = page.getByTestId('bank-line-excluded');
  await expect(excluded).toHaveCount(1);
  await expect(excluded.getByTestId('recorded-reversed')).toContainText('Запись в ERP отменили');
  expect(await noSideScroll(page)).toBe(true);
  await excluded.getByRole('button', { name: 'Вернуть к разбору' }).click();
  await expect(page.getByTestId('bank-line-excluded')).toHaveCount(0);
  await page.goto('/tasks');
  await expect(page.getByText('Вернуть строку к разбору')).toHaveCount(0);
});
