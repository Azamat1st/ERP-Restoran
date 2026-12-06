import { expect, test } from '@playwright/test';
import { resetE2eDb } from './support/db';
import { signIn } from './support/ui';

// Таск 25: «Расходы» и «Доходы» открываются у учредителя, управляющего и бухгалтера по ИП; видны только строки их области; итог на экране.
process.env.DATABASE_URL = process.env.DATABASE_URL_E2E;
process.env.UPLOAD_DIR = '.data/e2e-uploads';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

let password = '';

test.beforeAll(async () => {
  const { makeWorld, WORLD_PASSWORD, MONEY_WORLD_LEGAL_ENTITY_IDS } = await import('../src/testkit');
  const { ensurePlace, postMoneyMovements, upsertExpenseArticle } = await import('../src/domain/money');
  const { withTx } = await import('../src/domain/platform');
  const { randomUUID } = await import('node:crypto');
  password = WORLD_PASSWORD;
  await resetE2eDb();
  const w = await makeWorld();
  const now = new Date();
  const made = await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Хозтовары' });
  if (!made.ok) throw new Error('article');
  const today = now.toISOString().slice(0, 10);
  await withTx(async (tx) => {
    const till1 = await ensurePlace(tx, { kind: 'point_till', locationId: w.loc.rest1 }, now);
    const till2 = await ensurePlace(tx, { kind: 'point_till', locationId: w.loc.rest2 }, now);
    const bank = await ensurePlace(tx, { kind: 'bank_account', refId: randomUUID(), legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 }, now);
    const spend = (placeId: string, amount: number, extra: object) => ({ placeId, amountDelta: -amount, flow: 'expense' as const, articleId: made.data.id, businessDate: today, ...extra });
    const sys = { now };
    await postMoneyMovements(tx, sys, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true, lines: [spend(till1, 111_00, { locationId: w.loc.rest1 })] });
    await postMoneyMovements(tx, sys, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true, lines: [spend(till2, 222_00, { locationId: w.loc.rest2 })] });
    await postMoneyMovements(tx, sys, { source: { kind: 'bank_line', id: randomUUID() }, revision: 1, allowOverdraft: true,
      lines: [spend(bank, 333_00, { legalEntityId: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1 })] });
    await postMoneyMovements(tx, sys, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true,
      lines: [{ placeId: till1, amountDelta: 5_000_00, flow: 'revenue_cash', businessDate: today, locationId: w.loc.rest1 }] });
  });
});

test.afterAll(async () => {
  const { closeDb } = await import('../src/db/client');
  await closeDb();
});

const digits = (n: string) => new RegExp(n.split('').join('\\s?'));

test('учредитель: расходы всех источников с итогом и фильтром по источнику, доходы с выручкой', async ({ page }) => {
  await signIn(page, 'admin', password);
  await page.goto('/a/money/expenses');
  const report = page.getByTestId('expenses-report');
  await expect(report).toBeVisible();
  await expect(report).toContainText(digits('111'));
  await expect(report).toContainText(digits('222'));
  await expect(report).toContainText(digits('333'));
  await expect(report).toContainText(digits('666'));
  await page.goto('/a/money/income');
  await expect(page.getByTestId('income-report')).toContainText(digits('5'));
  await page.goto('/a/money/expenses?tab=shares');
  await expect(page.getByTestId('expense-shares')).toBeVisible();
});

test('управляющий видит расходы только своей точки', async ({ page }) => {
  await signIn(page, 'rest1', password);
  await page.goto('/l/expenses');
  const box = page.getByTestId('pt_expenses');
  await expect(box).toContainText(digits('111'));
  await expect(box).not.toContainText(digits('222'));
});

test('бухгалтер по ИП видит только строки своих ИП и доходы-безнал', async ({ page }) => {
  await signIn(page, 'ipacc', password);
  await page.goto('/ip/expenses');
  const box = page.getByTestId('ip_expenses');
  await expect(box).toContainText(digits('333'));
  await expect(box).not.toContainText(digits('111'));
  await page.goto('/ip/income');
  await expect(page.getByTestId('ip_income')).toBeVisible();
});
