import { expect, type Page, test } from '@playwright/test';
import pg from 'pg';
import { resetE2eDb } from './support/db';
import { msg, must, signIn } from './support/ui';

// Таск 15 (R39, история 22 части C): «Вставить из таблицы» на компьютере — вставка → сопоставление → ручной выбор
// несопоставленного → строки в той же форме → «Сохранить» уходит той же очередью (один POST /api/purchases, одна запись).
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

const UI = msg('ru', 'purchasing').ui;
const DAY = 86_400_000;
let password = '';
let seed: { dairy: string; rest1: string; rice: string; milk: string; lambMeat: string; water: string; purchaserId: string };

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { listLocations, listProducts, listSuppliers } = await import('../src/domain/catalog');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const name = <T extends { id: string; name: string }>(list: T[], id: string) => list.find((x) => x.id === id)!.name;
  const products = must(await listProducts(w.ctx.admin, {}));
  seed = { dairy: name(must(await listSuppliers(w.ctx.admin, {})), w.suppliers.dairy), rest1: name(must(await listLocations(w.ctx.admin, {})), w.loc.rest1),
    rice: name(products, w.products.rice), milk: name(products, w.products.milk), lambMeat: name(products, w.products.lambMeat),
    water: name(products, w.products.water), purchaserId: w.ctx.purchaser.actor.userId };
});
test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

/** Закупки закупщика на сервере: строки текущей ревизии по порядку. */
async function purchasesOf(userId: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL_E2E });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string; product: string; qty: number; price: number | null }>(
      `select d.id, p.name as product, l.qty::float8 as qty, l.price_per_unit::float8 as price
         from documents d join document_lines l on l.document_id = d.id and l.revision = d.current_revision join products p on p.id = l.product_id
        where d.author_user_id = $1 and d.type = 'purchase' order by l.line_no`, [userId]);
    return rows;
  } finally {
    await client.end();
  }
}

async function openOrder(page: Page) {
  await signIn(page, 'purchaser', password);
  await page.goto('/p/purchase?kind=supplier_order');
  await page.getByRole('searchbox', { name: 'Найти поставщика' }).fill(seed.dairy);
  await page.getByRole('button', { name: seed.dairy, exact: true }).first().click();
  await page.getByLabel(UI.form.to).selectOption({ label: seed.rest1 });
  await page.getByLabel(UI.form.deliveryDate).fill(new Date(Date.now() + DAY).toISOString().slice(0, 10));
}

test('на телефоне кнопки «Вставить из таблицы» нет', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'телефонная проверка');
  await openOrder(page);
  await expect(page.getByRole('searchbox', { name: 'Найти товар' })).toBeVisible();
  await expect(page.getByRole('button', { name: UI.paste.open })).toBeHidden();
});

test('вставка из таблицы: сопоставление, ручной выбор, строки в форме, «Сохранить» — одна отправка через очередь', async ({ page, isMobile }) => {
  test.skip(isMobile, 'вставка из таблицы — только на компьютере (R39)');
  const posts: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/purchases') posts.push(r.url()); });
  await openOrder(page);

  await page.getByRole('button', { name: UI.paste.open }).click();
  const sheet = page.getByRole('dialog', { name: UI.paste.title });
  // Как копирует Excel: табуляция, заголовок, десятичная запятая; у молока цены нет — она из суммы (800 / 10 = 80).
  const tsv = ['Товар\tКол-во\tЦена\tСумма', `${seed.rice.toLowerCase()}\t2,5\t95\t`, `${seed.milk} 3,2%\t10\t\t800`, 'Бара\t1,2\t650', 'Кинза\t6\t30'].join('\n');
  await sheet.getByLabel(UI.paste.field).fill(tsv);
  await sheet.getByRole('button', { name: UI.paste.parse }).click();

  const row = (i: number) => sheet.getByTestId(`paste-row-${i}`);
  await expect(row(0)).toContainText(UI.paste.status.found);
  await expect(row(1)).toContainText(UI.paste.status.check);
  await expect(row(1)).toContainText(`${seed.milk} · 10`);
  await expect(row(2)).toContainText(UI.paste.status.choose);
  await expect(row(3)).toContainText(UI.paste.status.notFound);
  await expect(sheet.getByRole('button', { name: UI.paste.add })).toBeDisabled();

  await row(2).getByRole('button', { name: seed.lambMeat, exact: true }).click();
  await expect(row(2)).toContainText(UI.paste.status.picked);
  await row(3).getByRole('searchbox', { name: 'Найти товар' }).fill(seed.water);
  await row(3).getByRole('button', { name: seed.water, exact: true }).click();
  await expect(row(3)).toContainText(UI.paste.status.picked);
  await sheet.getByRole('button', { name: UI.paste.add }).click();
  await expect(sheet).toBeHidden();

  // Строки — в той же форме, с количеством и ценой из таблицы.
  for (const [i, name, qty, price] of [[0, seed.rice, '2,5', '95'], [1, seed.milk, '10', '80'], [2, seed.lambMeat, '1,2', '650'], [3, seed.water, '6', '30']] as const) {
    await expect(page.getByTestId(`line-${i}`)).toContainText(name);
    await expect(page.locator(`input[name="qty-${i}"]`)).toHaveValue(qty);
    await expect(page.locator(`input[name="price-${i}"]`)).toHaveValue(price);
  }
  await page.getByRole('button', { name: UI.form.next }).click();
  await page.getByRole('button', { name: UI.review.save }).click();
  await expect(page.getByTestId('share-text')).toContainText('Заказ №');

  expect(posts).toHaveLength(1);
  const lines = await purchasesOf(seed.purchaserId);
  expect(new Set(lines.map((l) => l.id)).size).toBe(1);
  expect(lines.map((l) => [l.product, l.qty, l.price])).toEqual([[seed.rice, 2.5, 9500], [seed.milk, 10, 8000], [seed.lambMeat, 1.2, 65000], [seed.water, 6, 3000]]);
});
