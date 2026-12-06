import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, signIn } from './support/ui';

// Таск 09 (часть A2B, истории 19–21, 25, 26; R21–R23, A01): бухгалтер ИП разносит строку банка «Оплата от покупателя» с подсказкой по ИНН →
// долг гасится датой строки; «Нам должны» и карточка покупателя; печать накладной и xlsx; гл. бухгалтер исправляет принятое; поправка долга.
// Выписка — ЗАГОТОВКА стандарта 1CClientBankExchange, реквизиты заведомо ненастоящие.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });
test.skip(({ isMobile }) => isMobile, 'разнос банка, отчёт и исправление — рабочее место бухгалтера (проект desktop)');

const SALES = msg('ru', 'sales');
const STOCK_BEFORE = 50;
const LINE_DATE = '2026-12-03';

type World = Awaited<ReturnType<(typeof import('../src/testkit'))['makeWorld']>>;
let w: World;
let password = '';
let customerId = '';
let customerName = '';
let documentId = '';
let saleNumber = 0;

const statement = (account: string, inn: string, amount: string) => [
  '1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'Отправитель=Заготовка', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=07.12.2026',
  `РасчСчет=${account}`, 'НачальныйОстаток=0.00', `ВсегоПоступило=${amount}`, 'ВсегоСписано=0.00', `КонечныйОстаток=${amount}`, 'КонецРасчСчет',
  'СекцияДокумент=Платежное поручение', 'Номер=11', 'Дата=03.12.2026', `Сумма=${amount}`, 'ПлательщикСчет=40702810000000000777', `ПлательщикИНН=${inn}`,
  'Плательщик1=[демо] Покупатель', `ПолучательСчет=${account}`, 'ПолучательИНН=0000000001', 'Получатель1=ИП Заготовка', 'ДатаПоступило=03.12.2026',
  'НазначениеПлатежа=Оплата по накладной', 'КонецДокумента', 'КонецФайла', ''].join('\r\n');

async function debt() {
  const { getCustomerDebt } = await import('../src/domain/sales');
  const r = await getCustomerDebt(w.ctx.admin, { customerId });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
}

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD, MONEY_WORLD_LEGAL_ENTITY_IDS, fakePhoto } = await import('../src/testkit');
  const { addSalesWorld, SALES_WORLD_CUSTOMER } = await import('../src/testkit/salesWorld');
  const { localDateIn, withTx } = await import('../src/domain/platform');
  const { createDocument, postMovements } = await import('../src/domain/ledger');
  const { acceptSale, createSale } = await import('../src/domain/sales');
  const { uploadStatement } = await import('../src/domain/bank');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  if (!alertTypeDef('account_balance_mismatch')) (await import('../src/domain/bank/register')).register();
  const { getDb } = await import('../src/db/client');
  const { bankAccounts } = await import('../src/db/schema');
  const { eq } = await import('drizzle-orm');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  w = await makeWorld();
  customerId = (await addSalesWorld(w)).customerId;
  customerName = SALES_WORLD_CUSTOMER.name;
  // Остаток риса на складе — выпуском, чтобы отгрузка и исправление шли без перерасхода.
  await withTx(async (tx) => {
    const doc = await createDocument(tx, { ...w.ctx.admin, actingLocationId: w.loc.warehouse }, { type: 'output', kind: null, status: 'posted',
      locationId: w.loc.warehouse, lines: [{ productId: w.products.rice, qty: STOCK_BEFORE }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
  // Отгрузка 10 кг риса по 150 ₽, покупатель принял 6 → долг 900 ₽.
  const now = new Date().toISOString();
  const sale = await createSale(w.ctx.warehouse, { idempotencyKey: randomUUID(), customerId, lines: [{ productId: w.products.rice, qty: 10 }],
    carrierText: '[демо] Водитель', note: null, overdraftConfirmed: false, clientCreatedAt: now });
  if (!sale.ok) throw new Error(JSON.stringify(sale));
  documentId = sale.data.documentId;
  saleNumber = sale.data.number;
  const { getSettings } = await import('../src/domain/catalog');
  const today = localDateIn(new Date(), (await getSettings()).timezone);
  const accepted = await acceptSale(w.ctx.warehouse, { idempotencyKey: randomUUID(), documentId, expectedRevision: 1, acceptedOn: today,
    lines: [{ productId: w.products.rice, qty: 6 }], photoFileId: await fakePhoto(w.ctx.warehouse), clientCreatedAt: now });
  if (!accepted.ok) throw new Error(JSON.stringify(accepted));
  // Строка выписки: от покупателя пришло 500 ₽ на счёт ИП-1 — по ИНН система предложит покупателя.
  const [acc] = await getDb().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, MONEY_WORLD_LEGAL_ENTITY_IDS.ip1)).limit(1);
  const up = await uploadStatement(w.ctx.ipacc, { bytes: new TextEncoder().encode(statement(acc.accountNumber, SALES_WORLD_CUSTOMER.inn, '500.00')), format: '1c' });
  if (!up.ok) throw new Error(JSON.stringify(up));
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('бухгалтер ИП подтверждает «Оплату от покупателя» по ИНН — долг гасится датой строки банка', async ({ page }) => {
  expect((await debt()).balance).toBe(90_000);
  await signIn(page, 'ipacc', password);
  await page.goto('/ip/accounts?tab=lines');
  const line = page.getByTestId('bank-line-suggested');
  await expect(line).toHaveCount(1);
  await expect(line.getByTestId('line-suggested-customer')).toContainText(customerName);
  await line.getByTestId('line-confirm').click();
  await expect(page.getByTestId('bank-line-suggested')).toHaveCount(0);
  const after = await debt();
  expect(after.balance).toBe(40_000);
  expect(after.history.find((h) => h.kind === 'payment')).toMatchObject({ amount: -50_000, businessDate: LINE_DATE });
});

test('«Нам должны» и карточка покупателя: остаток, позиция, история «пришло · внесено»', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/customers');
  await expect(page.getByTestId('customers-list')).toContainText(customerName);
  await page.getByRole('link', { name: new RegExp(customerName) }).click();
  await expect(page.getByTestId('customer-debt')).toContainText(SALES.debt.balance.split(':')[0]);
  await expect(page.getByTestId('customer-debt-positions')).toContainText(`№ ${saleNumber}`);
  await expect(page.getByTestId('customer-debt-history')).toContainText('03.12.2026');
  await page.goto('/a/reports/customer_debts');
  await expect(page.getByRole('heading', { name: msg('ru', 'reports').title.customer_debts })).toBeVisible();
  await expect(page.locator(`text=${customerName} >> visible=true`).first()).toBeVisible();
});

test('накладная: печать A4 с ценой у учредителя и xlsx скачивается', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto(`/doc/${documentId}`);
  const block = page.getByTestId('sale-block');
  const download = page.waitForEvent('download');
  await block.getByTestId('sale-xlsx').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`sale-${saleNumber}.xlsx`);
  await block.getByTestId('sale-print').click();
  await page.waitForURL(`**/doc/${documentId}/print`);
  const sheet = page.getByTestId('print-sheet');
  await expect(sheet).toContainText(SALES.invoice.printTitle);
  await expect(sheet).toContainText(customerName);
  await expect(page.getByTestId('print-table')).toContainText(SALES.invoice.col.price);
});

test('гл. бухгалтер открывает отгрузку покупателю и исправляет принятое (QtyInput, причина) — долг пересчитан', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto(`/doc/${documentId}`);
  await page.getByTestId('sale-block').getByTestId('sale-correct').click();
  await page.waitForURL(`**/doc/${documentId}/correct`);
  await expect(page.getByRole('heading', { name: SALES.ui.correct.title })).toBeVisible();
  await page.locator('input[name="taken-0"]').fill('10');
  await page.locator('textarea[name="reason"]').fill('Покупатель досчитал');
  await page.getByRole('button', { name: SALES.ui.correct.submit, exact: true }).click();
  await page.waitForURL(`**/doc/${documentId}`);
  await expect(page.getByTestId('sale-block')).toContainText(`${SALES.ui.block.accepted}: 10`);
  expect((await debt()).balance).toBe(150_000 - 50_000);
});

test('учредитель вносит поправку долга с причиной — она в истории карточки', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto(`/a/customers/${customerId}`);
  await page.getByRole('link', { name: SALES.debt.adjust }).click();
  await page.waitForURL(`**/a/customers/${customerId}/debt`);
  const submit = page.getByRole('button', { name: SALES.debt.submit, exact: true });
  await expect(submit).toBeDisabled();
  await page.locator('select[name="direction"]').selectOption('down');
  await page.locator('input[name="amount"]').fill('100');
  await page.locator('textarea[name="reason"]').fill('Списание остатка по акту');
  await submit.click();
  await page.waitForURL(`**/a/customers/${customerId}`);
  await expect(page.getByTestId('customer-debt-history')).toContainText('Списание остатка по акту');
  expect((await debt()).balance).toBe(100_000 - 10_000);
});
