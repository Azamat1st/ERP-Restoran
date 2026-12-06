import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { msg, must, signIn } from './support/ui';

// Таск 12 (часть C, R29, R31), телефон: запросили 100 л, купили 60, приняли 58 — у закупщика «Осталось 42»;
// причина расхождения — чипы на итоге приёмки только после пересчёта (слепота), «Другое» требует комментария,
// без причин учредитель расхождение не решает.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });

const REC = msg('ru', 'receiving');
const REASONS = REC.ui.reasons as Record<string, string>;
const REASON = REC.reason as Record<string, string>;
const LEFT = msg('ru', 'purchasing').ui.tasks.left as string;
const ALERT = msg('ru', 'alerts');
const discrepancyCard = (page: Page) => page.getByRole('article', { name: ALERT.type.receipt_discrepancy as string });
/** Учредитель на /a/alerts нажимает «Списать» у тревоги расхождения (обработчик и проверка причин — на сервере). */
async function writeOff(page: Page) {
  await signIn(page, 'admin', password);
  await page.goto('/a/alerts?type=receipt_discrepancy');
  const done = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/a/alerts') && r.ok());
  await discrepancyCard(page).getByRole('button', { name: ALERT.action.write_off as string }).click();
  await done;
}

let password = '';
let resultUrl = '';
let recountAgain: () => Promise<void>;

test.beforeAll(async ({}, info) => {
  test.skip(info.project.name !== 'phone', 'итог приёмки и доска закупщика — сценарии телефона');
  const { fakePhoto, makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { createRequest } = await import('../src/domain/movement');
  const { listTasks, submitPurchase } = await import('../src/domain/purchasing');
  const { confirmReceipt, getBlindSheet, recount } = await import('../src/domain/receiving');
  const { registerAlertType } = await import('../src/domain/alerts');
  const { alertTypeDef } = await import('../src/domain/alerts/registry');
  // Сервер регистрирует виды сам (initDomain); здесь — только чтобы raise приёмки в этом процессе знал вид (другой файл мог уже зарегистрировать).
  if (!alertTypeDef('receipt_discrepancy')) registerAlertType({ type: 'receipt_discrepancy', actions: [] });
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  must(await createRequest(w.ctx.rest1, { idempotencyKey: randomUUID(), lines: [{ productId: w.products.milk, qty: 100 }], urgent: false,
    urgentReason: null, note: null, neededBy: null }));
  const [task] = must(await listTasks(w.ctx.purchaser, {}));
  const photo = await fakePhoto(w.ctx.purchaser, { purpose: 'receipt' });
  const now = new Date().toISOString();
  const { documentId } = must(await submitPurchase(w.ctx.purchaser, { idempotencyKey: randomUUID(), kind: 'self', supplierId: w.suppliers.marketSeller,
    toLocationId: w.loc.rest1, invoiceNumber: null, noReceipt: false, receiptTotal: 60_000, totalMismatchReason: null, deliveryDate: null,
    deliveryNote: null, lines: [{ productId: w.products.milk, taskIds: [task.id], qty: 60, pricePerUnit: 1000 }],
    photos: [{ fileId: photo, role: 'receipt' }], clientCreatedAt: now }));
  const sheet = must(await getBlindSheet(w.ctx.rest1, { documentId }));
  const { receiptId } = must(await confirmReceipt(w.ctx.rest1, { idempotencyKey: randomUUID(), documentId, photoIds: [], clientCreatedAt: now,
    lines: sheet.lines.map((l) => ({ lineId: l.lineId, productId: l.productId, qty: 58 })) }));
  resultUrl = `/l/receive/${documentId}?receipt=${receiptId}`;
  recountAgain = async () => { must(await recount(w.ctx.rest1, { idempotencyKey: randomUUID(), receiptId, lines: [{ productId: w.products.milk, qty: 58 }] })); };
});

test('недостача приёмки возвращается в задачу закупщика: 100 / 60 / 58 → осталось 42', async ({ page }) => {
  await signIn(page, 'purchaser', password);
  await page.goto('/p/tasks');
  await expect(page.getByText(LEFT.replace('{qty}', '42')).first()).toBeVisible();
});

test('причины расхождения: после пересчёта, «Другое» с комментарием, без причин решения нет', async ({ page }) => {
  await signIn(page, 'rest1', password);
  // В окне пересчёта строка под маской: ни чипов, ни кнопки — приёмщик ещё не знает, в какую сторону разошлось.
  await page.goto(resultUrl);
  await expect(page.getByRole('status').first()).toBeVisible();
  await expect(page.getByRole('button', { name: REASONS.save })).toHaveCount(0);
  await recountAgain();
  await writeOff(page);
  await expect(discrepancyCard(page).getByRole('alert')).toHaveText(REC.err.reasonsMissing as string);

  await signIn(page, 'rest1', password);
  await page.goto(resultUrl);
  await expect(page.getByText(REASONS.pick)).toBeVisible();
  const save = page.getByRole('button', { name: REASONS.save });
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: REASON.other }).click();
  await expect(page.getByRole('button', { name: REASON.other })).toHaveAttribute('aria-pressed', 'true');
  await expect(save).toBeDisabled();
  await page.getByLabel(REASONS.commentRequired).fill('часть пролили при разгрузке');
  await save.click();
  await expect(page.getByText(REASONS.saved)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await writeOff(page);
  await page.reload();
  await expect(discrepancyCard(page)).toHaveCount(0);
});
