import { randomUUID } from 'node:crypto';
import { expect, test, type Browser } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 26 (M-60, M-61): гл. бухгалтер сверяет терминал (карта − комиссия = зачислено), бухгалтеры по ИП закрывают свои ИП,
// гл. бухгалтер закрывает неделю последним. Данные — доменными функциями; выписка — синтетическая заготовка (M.7).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const WEEK = '2026-11-23';
const PHONE_WIDTH = 360;
let password = '';
let terminalKey = '';

const statement = (account: string) => ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'СекцияРасчСчет', 'ДатаНачала=23.11.2026', 'ДатаКонца=29.11.2026',
  `РасчСчет=${account}`, 'НачальныйОстаток=0.00', 'ВсегоПоступило=9850.00', 'ВсегоСписано=0.00', 'КонечныйОстаток=9850.00', 'КонецРасчСчет',
  'СекцияДокумент=Платежное поручение', 'Номер=1', 'Дата=26.11.2026', 'Сумма=9850.00', 'ПлательщикСчет=40702810000000000009', 'ПлательщикИНН=7700000099', 'Плательщик1=Банк-эквайер Заготовка',
  `ПолучательСчет=${account}`, 'ПолучательИНН=0000000001', 'Получатель1=ИП Заготовка', 'ДатаПоступило=26.11.2026', 'НазначениеПлатежа=Зачисление DEMO-T1 по реестру', 'КонецДокумента', 'КонецФайла', ''].join('\r\n');

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD, MONEY_WORLD_LEGAL_ENTITY_IDS } = await import('../src/testkit');
  const { getDb } = await import('../src/db/client');
  const { bankAccounts, cardTerminals, dailyReports } = await import('../src/db/schema');
  const { uploadStatement } = await import('../src/domain/bank');
  const { commissionOf, ensurePlace, postMoneyMovements } = await import('../src/domain/money');
  const { withTx } = await import('../src/domain/platform');
  const { eq } = await import('drizzle-orm');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  const { register: registerBank } = await import('../src/domain/bank/register');
  // тревоги банка регистрирует модуль; общий воркер Playwright мог уже зарегистрировать чужие виды, поэтому весь initDomain не зовём
  if (!alertTypeDef('card_recon_mismatch')) registerBank();
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const db = getDb();
  const [terminal] = await db.select().from(cardTerminals).where(eq(cardTerminals.reconCode, 'DEMO-T1'));
  terminalKey = `terminal:${terminal.id}`;
  const [acc] = await db.select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
  const gross = 1_000_000; const commission = commissionOf(gross, 1.5);
  const now = w.ctx.chief.now;
  await withTx(async (tx) => {
    const place = await ensurePlace(tx, { kind: 'transit_terminal', refId: terminal.id }, now);
    await postMoneyMovements(tx, { now }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, lines: [
      { placeId: place, amountDelta: gross, flow: 'revenue_card', locationId: terminal.locationId, legalEntityId: terminal.legalEntityId, businessDate: '2026-11-25' },
      { placeId: place, amountDelta: -commission, flow: 'commission', locationId: terminal.locationId, legalEntityId: terminal.legalEntityId, businessDate: '2026-11-25' }] });
  });
  await db.insert(dailyReports).values({ locationId: terminal.locationId, businessDate: '2026-11-25', status: 'checked', createdAt: now });
  const up = await uploadStatement(w.ctx.ipacc, { bytes: new TextEncoder().encode(statement(acc.accountNumber)), format: '1c' });
  if (!up.ok) throw new Error(`seed statement: ${up.error.code}`);
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

async function asRole(browser: Browser, baseURL: string | undefined, login: string) {
  const context = await browser.newContext({ baseURL, viewport: { width: PHONE_WIDTH, height: 800 } });
  const page = await context.newPage();
  await signIn(page, login, password);
  return page;
}
const noOverflow = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test('гл. бухгалтер сверяет терминал: 10 000 ₽ − 150 ₽ = 9 850 ₽ сошлось; бухгалтер по ИП только смотрит', async ({ browser, baseURL }) => {
  const chief = await asRole(browser, baseURL, 'chief');
  await chief.goto(`/a/money/acquiring?tab=recon&week=${WEEK}`);
  const row = chief.getByTestId(`recon-row-${terminalKey}`);
  await expect(row).toContainText(/9\s?850/);
  await expect(row).toContainText('Не сверено');
  expect(await noOverflow(chief)).toBe(true);
  await row.getByRole('link', { name: 'Сверить' }).click();
  await expect(chief.getByTestId('recon-form')).toBeVisible();
  await chief.getByTestId('recon-submit').click();
  await expect(chief.getByTestId(`recon-row-${terminalKey}`)).toContainText('Сошлось');

  const ip = await asRole(browser, baseURL, 'ipacc');
  await ip.goto(`/ip/acquiring?tab=recon&week=${WEEK}`);
  await expect(ip.getByTestId(`recon-row-${terminalKey}`)).toContainText('Сошлось');
  await expect(ip.getByRole('link', { name: 'Сверить' })).toHaveCount(0);
  expect(await noOverflow(ip)).toBe(true);
});

test('неделя банка: бухгалтеры по ИП закрывают свои ИП, гл. бухгалтер — последним, отчёты дня запираются', async ({ browser, baseURL }) => {
  const chief = await asRole(browser, baseURL, 'chief');
  await chief.goto(`/a/money/acquiring?tab=week&week=${WEEK}`);
  await expect(chief.getByTestId('week-waiting')).toBeVisible();
  await expect(chief.getByRole('button', { name: 'Закрыть неделю целиком' })).toHaveCount(0);

  for (const login of ['ipacc', 'ipacc2']) {
    const ip = await asRole(browser, baseURL, login);
    await ip.goto(`/ip/acquiring?tab=week&week=${WEEK}`);
    await ip.getByRole('button', { name: 'Закрыть неделю', exact: true }).click();
    await expect(ip.getByRole('dialog')).toContainText('отчёты дня этой недели закроются');
    await ip.getByRole('dialog').getByRole('button', { name: 'Закрыть неделю', exact: true }).click();
    await expect(ip.getByText('Закрыто', { exact: true }).first()).toBeVisible();
    expect(await noOverflow(ip)).toBe(true);
  }

  await chief.reload();
  await chief.getByRole('button', { name: 'Закрыть неделю целиком' }).click();
  await expect(chief.getByRole('dialog')).toContainText('Отменить нельзя');
  await chief.getByRole('dialog').getByRole('button', { name: 'Закрыть неделю целиком' }).click();
  await expect(chief.getByTestId('week-final-closed')).toBeVisible();
});
