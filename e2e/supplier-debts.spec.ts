import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { cameraShot, signIn } from './support/ui';

// Таск 17: закупка «в долг» → долг виден гл. бухгалтеру → частичная оплата из главной кассы → остаток;
// «Претензия поставщику» в тревоге приёмки уменьшает долг; закупщик видит свои накладные на /p/debts.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

let password = '';
let documentId = '';
let pointId = '';
let chief: import('../src/domain/platform/types').Ctx;
let admin: import('../src/domain/platform/types').Ctx;

test.beforeAll(async () => {
  const { makeWorld, fakePhoto, WORLD_PASSWORD, MONEY_WORLD_LEGAL_ENTITY_IDS } = await import('../src/testkit');
  const { submitPurchase } = await import('../src/domain/purchasing');
  const { postOpeningBalance } = await import('../src/domain/money');
  const { randomUUID } = await import('node:crypto');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  pointId = w.loc.rest1;
  chief = w.ctx.chief;
  admin = w.ctx.admin;
  const must = <T,>(r: { ok: true; data: T } | { ok: false; error: { code: string } }): T => { if (!r.ok) throw new Error(r.error.code); return r.data; };
  must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: randomUUID(), place: { kind: 'main_cash' }, amount: 50_000_000 }));
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  documentId = (must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.meatYard, toLocationId: w.loc.rest1,
    invoiceNumber: null, noReceipt: false, receiptTotal: 100_000, totalMismatchReason: null, deliveryDate: null, deliveryNote: null, paymentMethod: 'debt',
    legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, lines: [{ productId: w.products.rice, qty: 1, pricePerUnit: 100_000, priceConfirmed: true }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: w.ctx.purchaser.now.toISOString() })) as { documentId: string }).documentId;
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

/** Сумма на экране: пробелы (в том числе неразрывные) в числе не важны. */
const hasAmount = (digits: string) => new RegExp(digits.split('').join('\\s?'));

/** Приложить фото подписанной накладной к форме оплаты из кассы. */
const attachInvoice = async (page: import('@playwright/test').Page) =>
  page.locator('[data-testid="debt-pay-form"] input[type="file"]').setInputFiles({ name: 'nakladnaya.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });

test('закупка «в долг» → долг виден → частичная оплата из главной кассы → остаток', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto('/a/money/debts');
  await expect(page.getByTestId('debt-total')).toContainText(hasAmount('1000'));
  await expect(page.getByTestId('debt-supplier')).toHaveCount(1);
  await page.locator('input[name="total"]').fill('400');
  await expect(page.getByRole('button', { name: 'Оплатить из главной кассы' })).toBeDisabled(); // без фото накладной оплата недоступна
  await attachInvoice(page);
  await page.getByRole('button', { name: 'Оплатить из главной кассы' }).click();
  await expect(page.getByTestId('debt-paid')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('debt-total')).toContainText(hasAmount('600'));
});

test('«Претензия поставщику» в тревоге приёмки уменьшает долг', async ({ page }) => {
  const { getDb } = await import('../src/db/client');
  const { discrepancies } = await import('../src/db/schema');
  const { withTx } = await import('../src/domain/platform');
  const { onDiscrepancyAction } = await import('../src/domain/receiving/resolve');
  await getDb().insert(discrepancies).values({ source: 'receipt', incomingDocumentId: documentId, locationId: pointId, status: 'open', shortageValue: 20_000, isBlind: false, createdAt: chief.now });
  await withTx(async (tx) => {
    await onDiscrepancyAction(tx, chief, { document: { id: documentId } } as never, 'supplier_claim', { comment: null, employeeUserId: null });
    return { ok: true as const, data: null };
  });
  await signIn(page, 'chief', password);
  await page.goto('/a/money/debts');
  await expect(page.getByTestId('debt-total')).toContainText(hasAmount('400'));
});

test('закупщик на /p/debts видит остаток по своей накладной', async ({ page }) => {
  await signIn(page, 'purchaser', password);
  await page.goto('/p/debts');
  await expect(page.getByTestId('debt-total')).toContainText(hasAmount('400'));
});

test('оплата из подотчёта закупщика гасит долг (M-46)', async ({ page }) => {
  await signIn(page, 'chief', password);
  await page.goto('/a/money/debts');
  const form = page.getByTestId('debt-advance-form');
  await form.locator('select[name="advancePurchaser"]').selectOption({ index: 1 });
  await form.locator('input[name="advanceAmount"]').fill('100');
  await form.getByRole('button', { name: 'Отметить оплату из подотчёта' }).click();
  await expect(page.getByTestId('debt-advance-paid')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('debt-total')).toContainText(hasAmount('300'));
});

test('выше порога оплата ждёт учредителя: долг не меняется, после утверждения гасится (M-32)', async ({ page }) => {
  const { updateSettings } = await import('../src/domain/catalog');
  const { decideMainCashIssue } = await import('../src/domain/cash/transfers');
  const { getDb } = await import('../src/db/client');
  const { moneyDocs } = await import('../src/db/schema');
  const { desc, eq } = await import('drizzle-orm');
  const set = await updateSettings(admin, { thresholds: { mainCashIssueApprovalMin: 1_000 } });
  expect(set.ok).toBe(true);
  await signIn(page, 'chief', password);
  await page.goto('/a/money/debts');
  await page.locator('[data-testid="debt-pay-form"] input[name="total"]').fill('100');
  await attachInvoice(page);
  await page.getByRole('button', { name: 'Оплатить из главной кассы' }).click();
  await expect(page.getByTestId('debt-awaiting')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('debt-total')).toContainText(hasAmount('300'));
  const [doc] = await getDb().select({ id: moneyDocs.id }).from(moneyDocs).where(eq(moneyDocs.flow, 'debt_payment')).orderBy(desc(moneyDocs.createdAt)).limit(1);
  const decided = await decideMainCashIssue(admin, { docId: doc.id, step: 'approve', decision: 'approved' });
  expect(decided.ok && decided.data.status).toBe('done');
  await page.goto('/a/money/debts');
  await expect(page.getByTestId('debt-total')).toContainText(hasAmount('200'));
});
