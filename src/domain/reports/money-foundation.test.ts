import { beforeEach, describe, expect, it } from 'vitest';
import { makeWorld, resetDb, type World } from '@/testkit';
import { getReportMeta, listReports, REPORT_GROUPS, REPORT_IDS, REPORTS, type ReportDefinition } from './index';
import { visibleColumns } from './engine';

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
});
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? 'OK' : r.error!.code);

describe('отчёты первого круга «только админ» → + гл. бухгалтер (С23)', () => {
  it('гл. бухгалтер открывает закупки и журнал; users и workers — только учредитель', async () => {
    expect(code(await getReportMeta(w.ctx.chief, { reportId: 'purchases' }))).toBe('OK');
    expect(code(await getReportMeta(w.ctx.chief, { reportId: 'journal' }))).toBe('OK');
    expect(code(await getReportMeta(w.ctx.chief, { reportId: 'users' }))).toBe('FORBIDDEN');
    expect(code(await getReportMeta(w.ctx.chief, { reportId: 'workers' }))).toBe('FORBIDDEN');
    expect(code(await getReportMeta(w.ctx.admin, { reportId: 'users' }))).toBe('OK');
    for (const ctx of [w.ctx.ipacc, w.ctx.cashman, w.ctx.rest1]) expect(code(await getReportMeta(ctx, { reportId: 'purchases' })), ctx.actor.fullName).toBe('FORBIDDEN');
  });
});

describe('заготовки денежных отчётов (M.3.11)', () => {
  it('у каждого нового id есть определение с группой; без query отчёт отвечает NOT_FOUND и в списке не показан', async () => {
    const firstRound = 25;
    // Заготовки второго круга — до supplier_receipts; отчёты третьего круга (cutting…) строятся сразу с query.
    const newIds = REPORT_IDS.slice(firstRound, REPORT_IDS.indexOf('supplier_receipts') + 1);
    expect(newIds).toHaveLength(24);
    // Определения, которые таски-владельцы уже построили (с query), из заготовок выходят: locations_compare — таск 09; location_daily и supplier_receipts — таск 13; point_cash — таск 11; advances — таск 14; daily_reports — таск 15; payroll_payouts — таск 19.
    const BUILT: readonly string[] = ['locations_compare', 'location_daily', 'supplier_receipts', 'point_cash', 'advances', 'daily_reports', 'payroll_payouts', 'incomes', 'expenses', 'rent', 'card_reconciliation', 'founder_payouts', 'official_pay_register', 'money_flow', 'pnl', 'supplier_debts', 'bank_lines', 'payment_requests', 'inter_entity_debts', 'employee_debts', 'payroll_fot', 'cash_transfers', 'cash_discrepancies', 'cash_book'];
    for (const id of newIds) {
      expect(REPORT_GROUPS, id).toContain(REPORTS[id].group);
      if (BUILT.includes(id)) continue;
      expect(REPORTS[id].query, id).toBeUndefined();
    }
    expect(listReports(w.ctx.chief).some((r) => newIds.includes(r.id as never) && !BUILT.includes(r.id))).toBe(false);
  });

  it('доступ по таблице: ОПиУ — учредитель и гл. бухгалтер, а бух. по ИП и менеджер кассы — нет; банк — бух. по ИП', async () => {
    expect(REPORTS.pnl.access(w.ctx.chief.actor)).toBe(true);
    expect(REPORTS.pnl.access(w.ctx.admin.actor)).toBe(true);
    for (const ctx of [w.ctx.ipacc, w.ctx.cashman, w.ctx.rest1, w.ctx.purchaser]) expect(REPORTS.pnl.access(ctx.actor), ctx.actor.fullName).toBe(false);
    expect(REPORTS.bank_lines.access(w.ctx.ipacc.actor)).toBe(true);
    expect(REPORTS.bank_lines.access(w.ctx.cashman.actor)).toBe(false);
    expect(REPORTS.point_cash.access(w.ctx.cashman.actor)).toBe(true);
    expect(REPORTS.point_cash.access(w.ctx.ipacc.actor)).toBe(false);
    expect(REPORTS.daily_reports.access(w.ctx.cashman.actor)).toBe(false); // «Журнала отчётов» у менеджера кассы нет (С12)
  });

  it('области: управляющий — своя точка, менеджер кассы — обслуживаемые, бух. по ИП — свои ИП, закупщик — своё; учредитель без ограничения', () => {
    expect(REPORTS.expenses.scope(w.ctx.rest1.actor)).toEqual({ locationId: w.loc.rest1 });
    expect(REPORTS.point_cash.scope(w.ctx.cashman2.actor)).toEqual({ locationIds: [w.loc.rest1] });
    expect(REPORTS.bank_lines.scope(w.ctx.ipacc2.actor)).toEqual({ legalEntityIds: w.ctx.ipacc2.actor.legalEntityIds });
    expect(REPORTS.advances.scope(w.ctx.purchaser.actor)).toEqual({ authorUserId: w.ctx.purchaser.actor.userId });
    expect(REPORTS.expenses.scope(w.ctx.admin.actor)).toBeNull();
    expect(REPORTS.expenses.scope(w.ctx.chief.actor)).toBeNull();
  });
});

describe('moneyKind колонок (M.3.8)', () => {
  const def = (extra: Partial<ReportDefinition['columns'][number]>): ReportDefinition => ({
    id: 'pnl', titleKey: 't', filters: [], access: () => true, scope: () => null,
    columns: [{ id: 'price', labelKey: 'p', type: 'money', ...extra }, { id: 'name', labelKey: 'n', type: 'text' }],
  });
  it('по умолчанию деньги режутся seesMoney (товар), moneyKind finance — нет', () => {
    expect(visibleColumns(def({}), w.ctx.rest1.actor).map((c) => c.id)).toEqual(['name']);
    expect(visibleColumns(def({}), w.ctx.chief.actor).map((c) => c.id)).toEqual(['price', 'name']);
    expect(visibleColumns(def({ moneyKind: 'finance' }), w.ctx.rest1.actor).map((c) => c.id)).toEqual(['price', 'name']);
    expect(visibleColumns(def({ moneyKind: 'finance' }), w.ctx.ipacc.actor).map((c) => c.id)).toEqual(['price', 'name']);
  });
});
