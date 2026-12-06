// Таск 22 (R52, решение 8 части D+E): «Налоги и взносы с ФОТ» — начислено по файлу 1С против уплаченного со счёта, остаток нарастающим итогом.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { bankAccounts, bankLines, expenseArticles, officialPayFiles, officialPayRows } from '@/db/schema';
import { decideBankLine, uploadStatement } from '@/domain/bank';
import type { Ctx, Id } from '@/domain/platform/types';
import { makeWorld, resetDb, type World } from '@/testkit';
import { MONEY_WORLD_LEGAL_ENTITY_IDS as LE } from '@/testkit/moneyWorld';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { runReport } from './index';

let w: World;
let pw: PayrollWorld;
const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => { if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`); return r.data; };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);

/** Файл 1С ИП за месяц напрямую в таблицы: строки `[ндфл, взносы, сотрудник | null]`, время загрузки задаёт «действующий» файл. */
async function file(le: Id, month: string, rows: [number, number, Id | null][], at: string): Promise<void> {
  const db = getDb();
  const [f] = await db.insert(officialPayFiles).values({ legalEntityId: le, month, sha256: randomUUID(), rowsTotal: rows.length, authorUserId: w.ctx.chief.actor.userId,
    createdAt: new Date(at) }).returning({ id: officialPayFiles.id });
  await db.insert(officialPayRows).values(rows.map(([ndfl, contributions, employeeId], i) => ({ fileId: f.id, legalEntityId: le, month, rowNo: i + 2,
    fullName: `Строка ${i + 2}`, cardAmount: 100_00, ndfl, contributions, employeeId, createdAt: new Date(at) })));
}

/** Строка выписки ИП-1 (списание) с датой `dd.mm.yyyy`, разнесённая бухгалтером видом `flow`. */
async function paid(amount: string, date: string, flow: 'tax_payroll' | 'expense', n: string): Promise<void> {
  const acc = (await getDb().select().from(bankAccounts)).find((a) => a.legalEntityId === LE.ip1)!;
  const text = ['1CClientBankExchange', 'ВерсияФормата=1.03', 'Кодировка=UTF-8', 'СекцияРасчСчет', `ДатаНачала=${date}`, `ДатаКонца=${date}`, `РасчСчет=${acc.accountNumber}`,
    'НачальныйОстаток=900000.00', 'ВсегоПоступило=0.00', `ВсегоСписано=${amount}`, 'КонечныйОстаток=0.00', 'КонецРасчСчет',
    'СекцияДокумент=Платежное поручение', `Номер=${n}`, `Дата=${date}`, `Сумма=${amount}`, `ПлательщикСчет=${acc.accountNumber}`, 'ПлательщикИНН=0000000001', 'Плательщик1=ИП Заготовка',
    'ПолучательСчет=40102810000000000001', 'ПолучательИНН=7700000077', 'Получатель1=Казначейство Заготовка', `ДатаСписано=${date}`, `НазначениеПлатежа=Налоги ${n}`, 'КонецДокумента', 'КонецФайла', ''].join('\r\n');
  must(await uploadStatement(w.ctx.ipacc, { bytes: new TextEncoder().encode(text), format: '1c', fileName: `${n}.txt` }));
  const [line] = await getDb().select().from(bankLines).where(eq(bankLines.purpose, `Налоги ${n}`));
  const tax = flow === 'expense' ? { articleId: (await getDb().select().from(expenseArticles).where(eq(expenseArticles.systemCode, 'tax_payroll')))[0].id } : {};
  must(await decideBankLine(w.ctx.ipacc, { lineId: line.id, decision: 'post', flow, ...tax }));
}

const rowsOf = async (ctx: Ctx, filters: Record<string, unknown> = {}) => must(await runReport(ctx, { reportId: 'payroll_taxes', filters }));
const figures = (rows: Record<string, unknown>[]) => rows.map((r) => [r.legalEntity, r.month, r.ndfl, r.contributions, r.accrued, r.paid, r.toPay]);
const IP1 = '[демо] ИП-1';

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-20T07:00:00Z'));
  pw = await makePayrollWorld(w);
});

describe('отчёт payroll_taxes', () => {
  it('ноябрь начислен по действующему файлу (и несопоставленные строки), уплачен в декабре видом «Налоги с ФОТ» — остаток нарастающим итогом', async () => {
    await file(LE.ip1, '2026-11', [[999_00, 999_00, null]], '2026-12-01T07:00:00Z'); // прежний файл ноября — не действует
    await file(LE.ip1, '2026-11', [[1_200_00, 2_400_00, pw.official], [3_000_00, 23_400_00, null]], '2026-12-02T07:00:00Z');
    await paid('30000.00', '05.12.2026', 'tax_payroll', 'T1');
    await paid('5000.00', '06.12.2026', 'expense', 'E1'); // расход со статьёй «Налоги ИП: с ФОТ» — не уплата налога

    const page = await rowsOf(w.ctx.ipacc);
    expect(figures(page.rows)).toEqual([
      [IP1, '12.2026', 0, 0, 0, 30_000_00, 0],
      [IP1, '11.2026', 4_200_00, 25_800_00, 30_000_00, 0, 30_000_00],
    ]);
    expect(page.totals).toEqual({ ndfl: 4_200_00, contributions: 25_800_00, accrued: 30_000_00, paid: 30_000_00 });

    // Окно — до фильтра: декабрь отдельно всё равно ноль к уплате, ноябрь отдельно — 30 000.
    expect(figures((await rowsOf(w.ctx.chief, { period: { from: '2026-12-01', to: '2026-12-31' } })).rows)).toEqual([[IP1, '12.2026', 0, 0, 0, 30_000_00, 0]]);
    expect((await rowsOf(w.ctx.chief, { period: { from: '2026-11-10', to: '2026-11-20' } })).rows.map((r) => [r.month, r.toPay])).toEqual([['11.2026', 30_000_00]]);
  });

  it('область: гл. бухгалтер — все ИП, бухгалтер по ИП — свои; чужое ИП — ноль строк, пустая область — ноль строк; прочим — FORBIDDEN', async () => {
    await file(LE.ip1, '2026-11', [[100_00, 200_00, null]], '2026-12-02T07:00:00Z');
    await file(LE.ip3, '2026-11', [[300_00, 400_00, null]], '2026-12-02T07:00:00Z');

    expect((await rowsOf(w.ctx.chief)).rows.map((r) => [r.legalEntity, r.accrued])).toEqual([[IP1, 300_00], ['[демо] ИП-3', 700_00]]);
    expect((await rowsOf(w.ctx.ipacc)).rows.map((r) => r.legalEntity)).toEqual([IP1]);
    expect((await rowsOf(w.ctx.ipacc2)).rows.map((r) => r.legalEntity)).toEqual(['[демо] ИП-3']);
    expect((await rowsOf(w.ctx.ipacc2, { ip: LE.ip1 })).rows).toEqual([]);
    const none: Ctx = { ...w.ctx.ipacc, actor: { ...w.ctx.ipacc.actor, legalEntityIds: [] } };
    expect((await rowsOf(none)).rows).toEqual([]);
    expect((await rowsOf(w.ctx.chief, { ip: 'ИП-3' })).rows.map((r) => r.legalEntity)).toEqual(['[демо] ИП-3']);
    for (const ctx of [w.ctx.rest1, w.ctx.cashman, w.ctx.purchaser]) expect(code(await runReport(ctx, { reportId: 'payroll_taxes', filters: {} })), ctx.actor.fullName).toBe('FORBIDDEN');
  });
});
