import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { cameraShot, msg, signIn } from './support/ui';

// Таск 08 (часть A2B, истории 16–18, 22): склад отгружает покупателю с телефона → приёмка по факту с фото и частичным приёмом →
// непринятое вернулось в остаток, долг покупателя открыт на сумму принятого; отгрузка видна учредителю в журнале.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });
test.skip(({ isMobile }) => !isMobile, 'отгрузку покупателю и приёмку вносят с телефона (проект phone)');

const SALES = msg('ru', 'sales');
const COMMON = msg('ru', 'common');
const RICE = 'Рис';
const STOCK_BEFORE = 50;

type World = Awaited<ReturnType<(typeof import('../src/testkit'))['makeWorld']>>;
let w: World;
let password = '';
let customerName = '';
let ricePrice = 0;

async function riceAtWarehouse(): Promise<number> {
  const { getDb } = await import('../src/db/client');
  const { sql } = await import('drizzle-orm');
  const res = await getDb().execute(sql`SELECT coalesce(sum(qty_delta), 0)::float8 AS q FROM stock_movements
    WHERE location_id = ${w.loc.warehouse}::uuid AND product_id = ${w.products.rice}::uuid`);
  return Number((res.rows[0] as { q: number }).q);
}

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { addSalesWorld, SALES_WORLD_CUSTOMER } = await import('../src/testkit/salesWorld');
  const { withTx } = await import('../src/domain/platform');
  const { createDocument, postMovements } = await import('../src/domain/ledger');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  w = await makeWorld();
  const sales = await addSalesWorld(w);
  customerName = SALES_WORLD_CUSTOMER.name;
  ricePrice = sales.prices.rice;
  // Остаток риса на складе — выпуском, чтобы отгрузка шла без перерасхода.
  await withTx(async (tx) => {
    const doc = await createDocument(tx, { ...w.ctx.admin, actingLocationId: w.loc.warehouse }, { type: 'output', kind: null, status: 'posted',
      locationId: w.loc.warehouse, lines: [{ productId: w.products.rice, qty: STOCK_BEFORE }], idempotencyKey: randomUUID() });
    await postMovements(tx, { documentId: doc.id });
  });
});

test('склад отгружает покупателю → приёмка по факту с фото и частичным приёмом → долг на принятое, отгрузка в журнале', async ({ page }) => {
  await signIn(page, 'warehouse', password);
  await page.goto('/l');
  // Плитка «Отгрузка» склада — лист: первым прежняя отгрузка в точку, затем «Покупателю» (Общее решение 13).
  await page.getByTestId('section-ship').tap();
  await page.getByRole('dialog').getByRole('link', { name: SALES.op.sale, exact: true }).tap();
  await page.waitForURL('**/l/sale');
  await expect(page.getByRole('heading', { name: SALES.ui.sale.title })).toBeVisible();
  await page.locator('select[name="customer"]').selectOption({ label: customerName });
  await page.getByRole('button', { name: /^\+/ }).first().click();
  await page.getByPlaceholder(/товар/i).fill(RICE);
  await page.getByRole('button', { name: RICE, exact: true }).click();
  await page.locator('input[name="qty-0"]').fill('10');
  await page.locator('input[name="carrierText"]').fill('Водитель покупателя');
  await page.getByRole('button', { name: SALES.ui.sale.submit, exact: true }).click();
  await page.waitForURL(/\/doc\/[0-9a-f-]{36}$/);
  const documentId = new URL(page.url()).pathname.split('/').pop()!;
  await expect(page.getByTestId('sale-block')).toContainText(customerName);
  expect(await riceAtWarehouse()).toBeCloseTo(STOCK_BEFORE - 10, 3);

  // Приёмка по факту: покупатель принял 8 из 10, фото подписанной накладной обязательно.
  await page.getByRole('link', { name: SALES.ui.block.accept, exact: true }).tap();
  await page.waitForURL(`**/l/sale/${documentId}/accept`);
  await page.locator('input[name="taken-0"]').fill('8');
  const submit = page.getByRole('button', { name: SALES.ui.accept.submit, exact: true });
  await expect(submit).toBeDisabled();
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'nakladnaya.jpg', mimeType: 'image/jpeg', buffer: await cameraShot(page) });
  await expect(submit).toBeEnabled({ timeout: 15_000 });
  await submit.click();
  await page.waitForURL(`**/doc/${documentId}`);
  await expect(page.getByTestId('sale-block')).toContainText(`${SALES.ui.block.accepted}: 8`);

  // Непринятое вернулось в остаток склада; долг покупателя — на сумму принятого, срок — дата + срок покупателя.
  expect(await riceAtWarehouse()).toBeCloseTo(STOCK_BEFORE - 8, 3);
  const { getSale } = await import('../src/domain/sales');
  const sale = await getSale(w.ctx.admin, { documentId });
  expect(sale.ok && sale.data.status).toBe('received_with_discrepancy');
  expect(sale.ok && sale.data.debt?.amount).toBe(8 * ricePrice);
  expect(sale.ok && sale.data.debt?.dueDate).not.toBeNull();

  // Учредитель видит отгрузку в журнале и долг на карточке.
  await signIn(page, 'admin', password);
  await page.goto('/a/journal');
  // В журнале подпись вида есть и в скрытом фильтре: берём видимую строку.
  await expect(page.locator(`text=${COMMON.docType.sale} >> visible=true`).first()).toBeVisible();
  await page.goto(`/doc/${documentId}`);
  await expect(page.getByTestId('sale-debt')).toBeVisible();
});
