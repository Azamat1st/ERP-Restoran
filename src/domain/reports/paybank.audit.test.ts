// Аудит 2026-12 (paybank): воспроизведения находок по итогу ОПиУ сети — от него считается прибыль учредителям (`getProfitDistribution`).
// Тесты утверждают поведение из спецификации (round-2 spec.md:1019–1027, ADR 0013) и сейчас красные.
// Запуск: DATABASE_URL_TEST=postgresql://localhost:5432/erp_audpay_test npx vitest run src/domain/reports/paybank.audit.test.ts
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, bankLines, cardTerminals, cashRegisters, deliveryAggregators, expenseArticles, locations } from '@/db/schema';
import { decideBankLine, uploadStatement } from '@/domain/bank';
import { countShiftClose, issueFromMainCash, openShift, submitShift, type ShiftLineInput } from '@/domain/cash';
import { postOpeningBalance, upsertExpenseArticle } from '@/domain/money';
import { importOfficialPay, recordTimesheet } from '@/domain/payroll';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE, REST_WORKER_PIN } from '@/testkit/moneyWorld';
import { makePayrollWorld } from '@/testkit/payrollWorld';
import { pnlTotal } from './defs/pnl';
import { getProfitDistribution } from './founders/profit';
import { runReport } from './index';
import { fotAccrued } from './revenuePlan';

let w: World;
let pw: Awaited<ReturnType<typeof makePayrollWorld>>;
const DEC4 = new Date('2026-12-04T07:00:00Z');
const DAY = '2026-12-04';
const DEC = { from: '2026-12-01', to: '2026-12-31' };
const key = () => randomUUID();
const must = <T>(r: { ok: boolean; data?: T; error?: { code: string; messageKey?: string } }): T => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.data as T; };

beforeEach(async () => {
  await resetDb(); w = await makeWorld(); w.setNow(DEC4);
  pw = await makePayrollWorld(w);
});

/** Смена «Ресторана 1» за 04.12: выручка 170 000 ₽ (нал 50 000, карта 100 000, доставка 20 000) и расход 30 000 ₽ поставщику — из кассы или «в долг». */
async function runShift(paidBy: 'debt' | 'cash'): Promise<void> {
  const db = getDb();
  await db.update(locations).set({ hasCashRegister: true }).where(eq(locations.id, w.loc.rest1));
  await db.update(locations).set({ createdAt: new Date('2026-01-01T00:00:00Z') });
  const [{ id: reg }] = await db.select({ id: cashRegisters.id }).from(cashRegisters).where(eq(cashRegisters.locationId, w.loc.rest1));
  const [{ id: term }] = await db.select({ id: cardTerminals.id }).from(cardTerminals).where(eq(cardTerminals.locationId, w.loc.rest1));
  const [{ id: agg }] = await db.select({ id: deliveryAggregators.id }).from(deliveryAggregators);
  must(await upsertExpenseArticle(w.ctx.chief, { idempotencyKey: key(), name: 'Продукты у поставщика' }));
  const [{ id: article }] = await db.select({ id: expenseArticles.id }).from(expenseArticles).where(eq(expenseArticles.name, 'Продукты у поставщика'));
  const photo = await fakePhoto(w.ctx.rest1, { purpose: 'z_report' });
  const receipt = await fakePhoto(w.ctx.rest1, { purpose: 'receipt' });
  const lines: ShiftLineInput[] = [
    { kind: 'revenue_cash', registerId: reg, amount: 50_000_00, zNumber: 41, checks: 120, cumulativeTotal: 9_000_000_00, photoFileId: photo },
    { kind: 'revenue_card', terminalId: term, amount: 100_000_00 },
    { kind: 'revenue_delivery', aggregatorId: agg, amount: 20_000_00 },
    { kind: 'expense', articleId: article, payee: 'Мясной двор', amount: 30_000_00, paidBy, supplierId: w.suppliers.meatYard, photoFileId: receipt },
  ];
  const opened = 10_000_00;
  const { shiftId } = must(await openShift(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, kind: 'single', openedCount: opened, businessDate: DAY }));
  must(await countShiftClose(w.ctx.rest1, { shiftId, closingCount: opened + 50_000_00 - (paidBy === 'cash' ? 30_000_00 : 0), lines, signer: { workerId: w.workers.rest1Worker.id, pin: REST_WORKER_PIN } }));
  must(await submitShift(w.ctx.rest1, { shiftId, submitKey: key(), lines }));
}

describe('аудит: итог ОПиУ сети и прибыль учредителей', () => {
  it('контроль: расход смены из кассы уменьшает прибыль месяца', async () => {
    await runShift('cash');
    expect(await pnlTotal(w.ctx.admin, DEC)).toBe(140_000_00);
  });

  it('PAYBANK-11 расход смены «в долг» уменьшает прибыль месяца так же, как расход из кассы', async () => {
    await runShift('debt');
    const profit = must(await getProfitDistribution(w.ctx.admin, { month: '2026-12' })).profit;
    expect({ pnl: await pnlTotal(w.ctx.admin, DEC), founders: profit }).toEqual({ pnl: 140_000_00, founders: 140_000_00 });
    // строка точки — та же, что у расхода из кассы: точка смены и статья строки смены; итог точки сходится с итогом сети
    const report = must(await runReport(w.ctx.chief, { reportId: 'pnl', filters: { period: DEC, location: w.loc.rest1 } }));
    expect(report.rows.map((r) => [r.location, r.kind, r.article, r.amount])).toEqual([['Ресторан 1', 'expense', 'Продукты у поставщика', -30_000_00], ['Ресторан 1', 'revenue', null, 170_000_00]]);
    expect(report.totals).toMatchObject({ amount: 140_000_00 });
  });

  it('PAYBANK-12 ФОТ в ОПиУ = начислено + НДФЛ и взносы из файла 1С (а не выплаты месяца); уплата налогов банком числа не меняет', async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('1С');
    ws.addRow(['ФИО', 'ИНН сотрудника', 'На карту', 'НДФЛ', 'Взносы']); ws.addRow(['[демо] Сотрудник официальный', '', '8000,00', '1200,00', '2400,00']);
    must(await importOfficialPay(w.ctx.ipacc, { bytes: new Uint8Array(await wb.xlsx.writeBuffer()), legalEntityId: LE.ip1, month: '2026-12', fileName: 'zp.xlsx' }));
    for (const d of ['01', '02', '03', '04']) {
      must(await recordTimesheet(w.ctx.rest1, { idempotencyKey: key(), locationId: w.loc.rest1, workDate: `2026-12-${d}`, entries: [{ employeeId: pw.official, shifts: 1, hours: 8 }] }));
    }
    const accrued = (await fotAccrued(w.ctx.admin, '2026-12', undefined, null)).total; // 60 000 ₽ × 4 / 22
    const TAXES = 120_000 + 240_000;
    const [acc] = await getDb().select().from(bankAccounts).where(eq(bankAccounts.legalEntityId, LE.ip1));
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'bank_account', refId: acc.id, legalEntityId: LE.ip1 }, amount: 10_000_000, businessDate: '2026-11-30' }));
    const text = ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'СекцияРасчСчет', 'ДатаНачала=01.12.2026', 'ДатаКонца=04.12.2026', `РасчСчет=${acc.accountNumber}`, 'КонецРасчСчет',
      'СекцияДокумент=Платежное поручение', 'Номер=1', 'Дата=03.12.2026', 'Сумма=3600.00', `ПлательщикСчет=${acc.accountNumber}`, 'ПлательщикИНН=0000000001', 'Плательщик1=ИП Заготовка',
      'ПолучательСчет=40102810000000000009', 'ПолучательИНН=7700000098', 'Получатель1=Казначейство Заготовка', 'ДатаСписано=03.12.2026', 'НазначениеПлатежа=НДФЛ и взносы', 'КонецДокумента', 'КонецФайла', ''].join('\r\n');
    must(await uploadStatement(w.ctx.ipacc, { bytes: new TextEncoder().encode(text), format: '1c' }));
    const [line] = await getDb().select().from(bankLines);
    must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow: 'tax_payroll' }));

    // аванс из главной кассы — выплата, а не начисление: прибыль от него не меняется
    must(await postOpeningBalance(w.ctx.chief, { idempotencyKey: key(), place: { kind: 'main_cash' }, amount: 10_000_000 }));
    must(await issueFromMainCash(w.ctx.chief, { idempotencyKey: key(), purpose: 'salary_advance', amount: 100_000, employeeId: pw.official, month: '2026-12', acknowledged: true }));

    expect(accrued).toBe(1_090_909);
    expect(await pnlTotal(w.ctx.admin, DEC)).toBe(-(accrued + TAXES));
    expect(must(await getProfitDistribution(w.ctx.admin, { month: '2026-12' })).profit).toBe(-(accrued + TAXES));
    // строки: начисление — у точки сотрудника, налоги с ФОТ — общий расход без точки; итог отчёта без точки = итог сети
    const report = must(await runReport(w.ctx.chief, { reportId: 'pnl', filters: { period: DEC } }));
    expect(report.rows.map((r) => [r.location, r.kind, r.amount])).toEqual([['Ресторан 1', 'staff', -accrued]]);
    expect(report.totals).toMatchObject({ amount: -(accrued + TAXES) });
    // месяц начисления относится к своему последнему дню: период без 31.12 декабрьского ФОТ не несёт, сумма соседних периодов = месяц
    expect(await pnlTotal(w.ctx.admin, { from: '2026-12-01', to: '2026-12-15' })).toBe(0);
    expect(await pnlTotal(w.ctx.admin, { from: '2026-12-16', to: '2026-12-31' })).toBe(-(accrued + TAXES));
  });
});
