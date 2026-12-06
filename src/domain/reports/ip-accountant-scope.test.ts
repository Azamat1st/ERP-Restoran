// Таск 35 (ревью 02, 19, 26): бухгалтер по ИП ни в одном доступном ему отчёте не видит чужие ИП, наличные расходы и наличную часть зарплаты.
// Тест перебирает реестр REPORTS, а не список из головы: новый отчёт с доступом `ip_accountant` попадает в проверку сам.
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, bankLines, bankStatements, cardReconciliations, officialPayFiles, officialPayRows, payrollPayouts } from '@/db/schema';
import { ensurePlace, postMoneyMovements, upsertExpenseArticle, type MoneyLine } from '@/domain/money';
import { createPaymentRequest } from '@/domain/payables';
import { withTx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { REPORTS, runReport, type ReportId } from './index';

let w: World;
let pw: PayrollWorld;
const T0 = new Date('2026-12-04T07:00:00Z');
const PERIOD = { period: { from: '2026-12-01', to: '2026-12-31' } };
const CASH_ARTICLE = 'Наличный расход ИП-1';
const IP_NAME = { [LE.ip1]: '[демо] ИП-1', [LE.ip2]: '[демо] ИП-2', [LE.ip3]: '[демо] ИП-3' } as const;
const CASH_PAYOUT = 777_00;
const CARD_PAYOUT = 555_00;

async function seed(): Promise<void> {
  const db = getDb();
  const chiefArticle = await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: 'Банковская комиссия [тест]' });
  const cashArticle = await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: randomUUID(), name: CASH_ARTICLE });
  if (!chiefArticle.ok || !cashArticle.ok) throw new Error('article');
  const accounts = await db.select().from(bankAccounts);
  for (const le of [LE.ip1, LE.ip2, LE.ip3]) {
    const account = accounts.find((a) => a.legalEntityId === le) as { id: Id };
    const bank = await withTx((tx) => ensurePlace(tx, { kind: 'bank_account', refId: account.id, legalEntityId: le }, T0));
    const base = { placeId: bank, legalEntityId: le, businessDate: '2026-12-03' };
    await withTx((tx) => postMoneyMovements(tx, { now: T0 }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true,
      lines: [{ ...base, amountDelta: 900_00, flow: 'other_income' }, { ...base, amountDelta: -100_00, flow: 'expense', articleId: chiefArticle.data.id }] as MoneyLine[] }));
    const [statement] = await db.insert(bankStatements).values({ bankAccountId: account.id, legalEntityId: le, periodFrom: '2026-12-01', periodTo: '2026-12-31', format: '1c',
      fileSha: randomUUID(), uploadedBy: w.ctx.chief.actor.userId, createdAt: T0 }).returning({ id: bankStatements.id });
    await db.insert(bankLines).values({ statementId: statement.id, bankAccountId: account.id, legalEntityId: le, lineHash: randomUUID(), date: '2026-12-03', direction: 'in',
      amount: 900_00, counterpartyName: 'Контрагент', purpose: 'Оплата', createdAt: T0 });
    await db.insert(cardReconciliations).values({ subjectKey: `encashment:${randomUUID()}`, kind: 'encashment', legalEntityId: le, weekStart: '2026-12-07', revision: 1,
      expectedGross: 1000_00, commission: 20_00, received: 980_00, diff: 0, withinTolerance: 1, lineIds: [], idempotencyKey: randomUUID(), createdBy: w.ctx.chief.actor.userId, createdAt: T0 });
    const made = await createPaymentRequest(w.ctx.chief, { idempotencyKey: randomUUID(), payeeName: 'ООО Мясо', amount: 100_000, legalEntityId: le, purpose: 'За мясо', dueDate: '2026-12-06' });
    if (!made.ok) throw new Error('payment request');
  }
  // наличный расход ИП-1 из кассы точки: бухгалтеру по ИП наличные не показываются
  const till = await withTx((tx) => ensurePlace(tx, { kind: 'point_till', locationId: w.loc.rest1, legalEntityId: LE.ip1 }, T0));
  await withTx((tx) => postMoneyMovements(tx, { now: T0 }, { source: { kind: 'shift', id: randomUUID() }, revision: 1, allowOverdraft: true,
    lines: [{ placeId: till, legalEntityId: LE.ip1, locationId: w.loc.rest1, businessDate: '2026-12-03', amountDelta: -50_00, flow: 'expense', articleId: cashArticle.data.id }] as MoneyLine[] }));
  const payout = (employeeId: Id, channel: 'cash' | 'card', amount: number, le: Id) => ({ employeeId, month: '2026-12', channel, amount, legalEntityId: le, status: 'active' as const,
    source: channel === 'card' ? 'bank' : 'main_cash', authorUserId: w.ctx.chief.actor.userId, createdAt: T0 });
  await db.insert(payrollPayouts).values([payout(pw.official, 'card', CARD_PAYOUT, LE.ip1), payout(pw.official, 'cash', CASH_PAYOUT, LE.ip1),
    payout(pw.ip3Official, 'card', CARD_PAYOUT, LE.ip3), payout(pw.ip3Official, 'cash', CASH_PAYOUT, LE.ip3)]);
  for (const [le, employeeId] of [[LE.ip1, pw.official], [LE.ip3, pw.ip3Official]] as const) {
    const [file] = await db.insert(officialPayFiles).values({ legalEntityId: le, month: '2026-12', sha256: randomUUID(), rowsTotal: 1, authorUserId: w.ctx.chief.actor.userId, createdAt: T0 }).returning({ id: officialPayFiles.id });
    await db.insert(officialPayRows).values({ fileId: file.id, legalEntityId: le, month: '2026-12', rowNo: 1, fullName: 'Сотрудник', cardAmount: CARD_PAYOUT, ndfl: 7_00, contributions: 9_00, employeeId, createdAt: T0 });
  }
}

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  pw = await makePayrollWorld(w);
  await seed();
});

const reportsOf = (ctx: Ctx): ReportId[] => (Object.values(REPORTS).filter((d) => d.access(ctx.actor) && d.id !== 'my_history')).map((d) => d.id);
const rowsOf = async (ctx: Ctx, reportId: ReportId) => {
  const res = await runReport(ctx, { reportId, filters: PERIOD });
  if (!res.ok) throw new Error(`${reportId}: ${JSON.stringify(res.error)}`);
  return res.data.rows;
};
const text = (rows: unknown[]) => JSON.stringify(rows);

describe('бухгалтер по ИП: области во всех доступных отчётах реестра', () => {
  it('реестр содержит ожидаемые отчёты бухгалтера по ИП (новый отчёт — осознанно добавить сюда и сидом выше)', () => {
    expect(reportsOf(w.ctx.ipacc).sort()).toEqual(['bank_lines', 'card_reconciliation', 'expenses', 'incomes', 'money_flow', 'official_pay_register', 'payment_requests', 'payroll_payouts', 'payroll_taxes']);
  });

  it('ИП-1 и ИП-2 видят свои строки в каждом отчёте и ни одной строки ИП-3; ИП-3 — наоборот', async () => {
    for (const id of reportsOf(w.ctx.ipacc)) {
      const own = text(await rowsOf(w.ctx.ipacc, id));
      expect(own, `${id}: свои строки`).not.toBe('[]');
      expect(own, `${id}: чужой ИП-3`).not.toContain(IP_NAME[LE.ip3]);
      const other = text(await rowsOf(w.ctx.ipacc2, id));
      expect(other, `${id}: ИП-3 свои строки`).not.toBe('[]');
      expect(other, `${id}: чужие ИП-1`).not.toContain(IP_NAME[LE.ip1]);
      expect(other, `${id}: чужие ИП-2`).not.toContain(IP_NAME[LE.ip2]);
    }
  });

  it('расходы бухгалтера по ИП — только банк: наличного расхода точки нет, у учредителя он есть', async () => {
    expect(text(await rowsOf(w.ctx.ipacc, 'expenses'))).not.toContain(CASH_ARTICLE);
    expect(text(await rowsOf(w.ctx.admin, 'expenses'))).toContain(CASH_ARTICLE);
  });

  it('выплаты и реестр официальных: только банковская (официальная) часть, наличных выплат и суммы «наличными» нет', async () => {
    const payouts = await rowsOf(w.ctx.ipacc, 'payroll_payouts');
    expect(payouts.length).toBeGreaterThan(0);
    expect(payouts.map((r) => r.kind)).toEqual(['card']);
    expect(text(payouts)).not.toContain(String(CASH_PAYOUT));
    expect(text(await rowsOf(w.ctx.ipacc, 'official_pay_register'))).not.toContain(String(CASH_PAYOUT));
    expect((await rowsOf(w.ctx.admin, 'payroll_payouts')).some((r) => r.kind === 'cash')).toBe(true);
  });
});
