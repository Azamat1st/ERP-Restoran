import { randomUUID } from 'node:crypto';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { localDate, msg, must, signIn } from './support/ui';

// Таск 14 (часть C, R35–R38), телефон: поиск журнала закупок по накладной, товару и нашему номеру; «Итог / Оплачено / Остаток»
// у учредителя и их нет у закупщика; «Изменить срок» в долгах поставщикам (гл. бухгалтер) и в блоке «Оплата» карточки закупки
// (учредитель), «Требуется сверка»; «в прошлый раз: цена, дата, поставщик» в строке ввода закупки.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });

const DAY = 86_400_000;
const COL = msg('ru', 'reports').col as Record<string, string>;
const DEBTS = msg('ru', 'debts').ui as Record<string, string> & { payment: Record<string, string> };
const FORM = msg('ru', 'purchasing').ui.form as Record<string, string>;
const SEARCH = msg('ru', 'reports').filter.search as string;
const OVERFLOW = msg('ru', 'kit').overflow.label as string;
const dmy = (ymd: string) => ymd.split('-').reverse().join('.');
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k: string) => values[k]);

let password = '';
let money: (kopecks: number) => string;
let seed: { p1: string; p2: string; p2Number: number; today: string; due1: string; due2: string; supplier: string };

test.beforeAll(async ({}, info) => {
  test.skip(info.project.name !== 'phone', 'журнал, долги и форма закупки — сценарии телефона');
  const { makeWorld, fakePhoto, WORLD_PASSWORD } = await import('../src/testkit');
  const { getSettings } = await import('../src/domain/catalog');
  const { submitPurchase } = await import('../src/domain/purchasing');
  const { applyBankPayment } = await import('../src/domain/payables');
  const { getDb } = await import('../src/db/client');
  const { sql } = await import('drizzle-orm');
  const { formatMoney } = await import('../src/i18n/format');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const settings = await getSettings();
  money = (kopecks) => formatMoney(kopecks, { locale: 'ru', symbol: settings.currencySymbol });
  const today = localDate(settings.timezone);
  const buy = async (productId: string, total: number, invoiceNumber: string | null) => {
    const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
    return must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard,
      toLocationId: w.loc.warehouse, invoiceNumber, noReceipt: false, receiptTotal: total, totalMismatchReason: null, deliveryDate: null, deliveryNote: null,
      paymentMethod: 'debt', lines: [{ productId, qty: 1, pricePerUnit: total, priceConfirmed: true }], photos: [{ fileId: photo, role: 'receipt' }],
      clientCreatedAt: new Date().toISOString() })).documentId;
  };
  // Рис 1 000 по накладной «НК-Юг 7», оплачено 400 — остаток 600 и «Требуется сверка»; вода 500 без оплаты.
  const p1 = await buy(w.products.rice, 100_000, 'НК-Юг 7');
  const p2 = await buy(w.products.water, 50_000, null);
  const db = getDb();
  const invoice = String((await db.execute(sql`select id from supplier_debt_entries where kind = 'invoice' and document_id = ${p1}::uuid`)).rows[0].id);
  await db.transaction((tx) => applyBankPayment(tx as never, w.ctx.chief, { lineId: randomUUID(), supplierId: w.suppliers.meatYard, legalEntityId: null,
    amount: 40_000, allocations: [{ invoiceEntryId: invoice, amount: 40_000 }] }));
  const p2Number = Number((await db.execute(sql`select number from documents where id = ${p2}::uuid`)).rows[0].number);
  seed = { p1, p2, p2Number, today, due1: localDate(settings.timezone, new Date(Date.now() + 10 * DAY)),
    due2: localDate(settings.timezone, new Date(Date.now() + 20 * DAY)), supplier: 'Мясной двор' };
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

/** Поиск журнала: ввод и Enter; ждём, пока карточек станет `count`. */
async function search(page: Page, table: Locator, text: string, count: number) {
  await table.getByRole('searchbox', { name: SEARCH }).fill(text);
  await table.getByRole('searchbox', { name: SEARCH }).press('Enter');
  await expect(table.getByRole('listitem')).toHaveCount(count);
}

test('founder: search by invoice, product and our number; «Итог / Оплачено / Остаток» with totals', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/reports/purchases');
  const table = page.getByTestId('table-purchases');
  await expect(table.getByRole('listitem')).toHaveCount(2);
  await search(page, table, 'нк юг', 1);
  const cards = table.locator('[role="list"]');
  // Итоги карточек телефона: подпись колонки и сумма рядом.
  await expect(cards).toContainText(`${COL.payTotal}${money(100_000)}`);
  await expect(cards).toContainText(`${COL.payPaid}${money(40_000)}`);
  await expect(cards).toContainText(`${COL.payRemaining}${money(60_000)}`);
  await search(page, table, 'вод', 1);
  await expect(cards).toContainText(`${COL.payRemaining}${money(50_000)}`);
  await search(page, table, String(seed.p2Number), 1);
  await expect(cards).toContainText(`${COL.payTotal}${money(50_000)}`);
});

test('chief: «Изменить срок» in supplier debts — the new due date is on the invoice row', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto('/a/money/debts');
  // Номер накладной в строку долга закупка не пишет — строку узнаём по сумме и оплате.
  const row = page.getByTestId('debt-invoice').filter({ hasText: fill(DEBTS.line, { amount: money(100_000), paid: money(40_000) }) });
  await row.getByRole('button', { name: OVERFLOW }).click();
  await page.getByRole('dialog').getByRole('button', { name: DEBTS.changeDue, exact: true }).click();
  const sheet = page.getByTestId('due-date-sheet');
  await sheet.getByLabel(DEBTS.dueDate).fill(seed.due1);
  await page.getByRole('dialog').getByRole('button', { name: DEBTS.save, exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(row).toContainText(fill(DEBTS.due, { date: dmy(seed.due1) }));
});

test('founder: «Оплата» on the purchase card — figures, due date, «Требуется сверка», «Изменить срок»', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto(`/doc/${seed.p1}`);
  const block = page.getByTestId('purchase-payment');
  await expect(block).toContainText(DEBTS.payment.needsReconcile);
  await expect(block).toContainText(`${DEBTS.payment.total}${money(100_000)}`);
  await expect(block).toContainText(`${DEBTS.payment.paid}${money(40_000)}`);
  await expect(block).toContainText(`${DEBTS.payment.remaining}${money(60_000)}`);
  await expect(block).toContainText(`${DEBTS.payment.due}${dmy(seed.due1)}`);
  await block.getByRole('button', { name: DEBTS.changeDue, exact: true }).click();
  const sheet = page.getByTestId('due-date-sheet');
  await sheet.getByLabel(DEBTS.dueDate).fill(seed.due2);
  await page.getByRole('dialog').getByRole('button', { name: DEBTS.save, exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(block).toContainText(`${DEBTS.payment.due}${dmy(seed.due2)}`);
});

test('purchaser: no money columns in «Мои закупки», no network journal; card without «Изменить срок»; «в прошлый раз» in the line', async ({ page }) => {
  await signIn(page, 'purchaser', password);
  await page.goto('/p/purchases');
  const mine = page.getByTestId('table-my_purchases');
  await expect(mine.getByRole('listitem')).toHaveCount(2);
  await search(page, mine, 'нкюг', 1);
  for (const label of [COL.payTotal, COL.payPaid, COL.payRemaining]) await expect(mine.getByText(label, { exact: true })).toHaveCount(0);
  await expect(mine).not.toContainText(`${COL.payPaid}:`);
  await page.goto('/a/reports/purchases');
  await expect(page.getByTestId('table-purchases')).toHaveCount(0);

  await page.goto(`/doc/${seed.p1}`);
  const block = page.getByTestId('purchase-payment');
  await expect(block).toContainText(`${DEBTS.payment.remaining}${money(60_000)}`);
  await expect(block.getByRole('button', { name: DEBTS.changeDue })).toHaveCount(0);

  await page.goto('/p/purchase?kind=self');
  await page.getByRole('searchbox', { name: 'Найти поставщика' }).fill(seed.supplier);
  await page.getByRole('button', { name: seed.supplier, exact: true }).first().click();
  await page.getByRole('searchbox', { name: 'Найти товар' }).fill('Рис');
  await page.getByRole('button', { name: 'Рис', exact: true }).first().click();
  await expect(page.getByTestId('last-time-0')).toHaveText(
    `${fill(FORM.lastTime, { price: money(100_000) })} · ${dmy(seed.today)} · ${seed.supplier}`);
});
