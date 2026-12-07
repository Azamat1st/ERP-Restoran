import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { localDate, msg, must, signIn } from './support/ui';

// Таск 13 (часть C, R24, R25, R26, R27), телефон: учредитель назначает задачу закупщику — у назначенного она первой в «Назначено вам»,
// у другого закупщика — в свёрнутом «Назначено другим» без «Взять»; «Нужно к» на задаче; в карточке заказа поставщику блок «Сроки» —
// «Обещано», «Просрочено», «Перенести срок» с причиной из списка и история переносов; приёмщик видит даты без кнопки.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial' });

const DAY = 86_400_000;
const PUR = msg('ru', 'purchasing');
const ASSIGN = PUR.ui.assign as Record<string, string>;
const TASKS = PUR.ui.tasks as Record<string, string>;
const DATES = PUR.ui.dates as Record<string, string>;
const REASON = PUR.delay.reason as Record<string, string>;
const NEEDED_BY_SHORT = msg('ru', 'movement').request.neededByShort as string;
const dmy = (ymd: string) => ymd.split('-').reverse().join('.');
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k]));

let password = '';
let seed: { dated: number; plain: number; neededBy: string; orderId: string; promised: string; newDate: string };
let delaysOf: (documentId: string) => Promise<number>;

test.beforeAll(async ({}, info) => {
  test.skip(info.project.name !== 'phone', 'доска закупщика и карточка заказа — сценарии телефона');
  const { makeWorld, WORLD_PASSWORD } = await import('../src/testkit');
  const { getSettings } = await import('../src/domain/catalog');
  const { createRequest } = await import('../src/domain/movement');
  const { getDeliveryDates, submitPurchase } = await import('../src/domain/purchasing');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const tz = (await getSettings()).timezone;
  const today = localDate(tz);
  const neededBy = localDate(tz, new Date(Date.now() + 3 * DAY));
  const request = async (ctx: typeof w.ctx.rest1, date: string | null) => must(await createRequest(ctx, { idempotencyKey: randomUUID(),
    lines: [{ productId: w.products.milk, qty: 4 }], urgent: false, urgentReason: null, note: null, neededBy: date }));
  // Заявка с «Нужно к» идёт на доске первой; назначаем вторую — у назначенного она поднимется над первой.
  const dated = await request(w.ctx.rest1, neededBy);
  const plain = await request(w.ctx.rest2, null);
  // Заказ, созданный три дня назад с обещанной датой позавчера: к сейчас срок прошёл.
  const past = { ...w.ctx.purchaser, now: new Date(Date.now() - 3 * DAY) };
  const promised = localDate(tz, new Date(Date.now() - 2 * DAY));
  const order = must(await submitPurchase(past, { idempotencyKey: randomUUID(), kind: 'supplier_order', supplierId: w.suppliers.dairy,
    toLocationId: w.loc.warehouse, invoiceNumber: null, noReceipt: false, receiptTotal: null, totalMismatchReason: null, deliveryDate: promised,
    deliveryNote: null, lines: [{ productId: w.products.milk, qty: 20, pricePerUnit: 1000 }], photos: [], clientCreatedAt: past.now.toISOString() }));
  seed = { dated: dated.number, plain: plain.number, neededBy, orderId: order.documentId, promised,
    newDate: localDate(tz, new Date(Date.now() + 2 * DAY)) };
  expect(seed.newDate > today).toBe(true);
  delaysOf = async (documentId) => {
    const r = must(await getDeliveryDates(w.ctx.admin, { documentId }));
    return r?.delays.length ?? 0;
  };
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

test('founder assigns a task: first in «Назначено вам» for the assignee, folded without «Взять» for another purchaser', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/purchasing/tasks');
  const group = page.getByRole('heading', { name: new RegExp(`№ ${seed.plain} ·`) }).locator('xpath=ancestor::section[1]');
  await group.getByRole('button', { name: ASSIGN.assign, exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Закупщик 1', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(group.getByText(fill(ASSIGN.assignedTo, { name: 'Закупщик 1' }))).toBeVisible();
  const datedGroup = page.getByRole('heading', { name: new RegExp(`№ ${seed.dated} ·`) });
  // Точка и срок разделены текстом: не «Ресторан 1к 10.12.2026».
  await expect(datedGroup).toContainText(` · ${fill(NEEDED_BY_SHORT, { date: dmy(seed.neededBy) })}`);

  await signIn(page, 'purchaser', password);
  await page.goto('/p/tasks');
  const board = page.getByRole('region', { name: TASKS.title });
  await expect(board.locator('h2').first()).toHaveText(TASKS.assignedToYou);
  const mine = board.getByRole('heading', { name: TASKS.assignedToYou }).locator('xpath=ancestor::section[1]');
  await expect(mine.getByRole('listitem').first()).toContainText(fill(TASKS.fromRequest, { number: seed.plain }));
  const free = board.getByRole('heading', { name: TASKS.allTasks }).locator('xpath=ancestor::section[1]');
  await expect(free.getByRole('listitem').first()).toContainText(fill(NEEDED_BY_SHORT, { date: dmy(seed.neededBy) }));
  await expect(board.getByTestId('assigned-to-others')).toHaveCount(0);

  await signIn(page, 'purchaser2', password);
  await page.goto('/p/tasks');
  const board2 = page.getByRole('region', { name: TASKS.title });
  await expect(board2.getByRole('heading', { name: TASKS.assignedToYou })).toHaveCount(0);
  const others = board2.getByTestId('assigned-to-others');
  await expect(others).toContainText(fill(TASKS.assignedToOthers, { count: 1 }));
  await others.locator('summary').click();
  const card = others.getByRole('listitem').filter({ hasText: fill(TASKS.fromRequest, { number: seed.plain }) });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: TASKS.take })).toHaveCount(0);
  await expect(board2.getByRole('button', { name: TASKS.take })).toHaveCount(1);
});

test('the purchaser shifts an overdue promised date with a reason; the receiver sees the dates without the button', async ({ page }) => {
  await signIn(page, 'purchaser', password);
  await page.goto(`/doc/${seed.orderId}`);
  const block = page.getByTestId('delivery-dates');
  await expect(block).toContainText(fill(DATES.promised, { date: dmy(seed.promised) }));
  await expect(block).toContainText(DATES.overdue);
  await block.getByRole('button', { name: DATES.shift }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByLabel(DATES.dateUnknown)).toBeVisible();
  const submit = sheet.getByRole('button', { name: DATES.shift });
  await sheet.getByLabel(DATES.newDate).fill(seed.newDate);
  await expect(submit).toBeDisabled();
  await sheet.getByRole('button', { name: REASON.out_of_stock }).click();
  await submit.click();
  await expect(sheet).toBeHidden();
  await expect(block).toContainText(fill(DATES.promised, { date: dmy(seed.newDate) }));
  await expect(block).not.toContainText(DATES.overdue);
  await expect(block.getByRole('listitem')).toHaveCount(1);
  await expect(block.getByRole('listitem')).toContainText(fill(DATES.moved, { from: dmy(seed.promised), to: dmy(seed.newDate) }));
  await expect(block.getByRole('listitem')).toContainText(REASON.out_of_stock);
  expect(await delaysOf(seed.orderId)).toBe(1);

  await signIn(page, 'warehouse', password);
  await page.goto(`/doc/${seed.orderId}`);
  await expect(page.getByTestId('delivery-dates')).toContainText(fill(DATES.promised, { date: dmy(seed.newDate) }));
  await expect(page.getByTestId('delivery-dates').getByRole('button', { name: DATES.shift })).toHaveCount(0);
});
