import { describe, expect, it } from 'vitest';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from '@/testkit/moneyWorld';
import type { Actor, Role } from '@/domain/platform/types';
import { can, PERMISSIONS, type Permission, type PermissionScope } from './index';

// Матрица M.5, переписанная из спецификации: Т — своя точка, О — обслуживаемые точки, ИП — свои ИП, С — своё, да — везде.
const OWN = '00000000-0000-4000-8000-0000000000b1';
const FOREIGN = '00000000-0000-4000-8000-0000000000b2';
const ME = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000c2';
const IP_OWN = MONEY_WORLD_LEGAL_ENTITY_IDS.ip1;
const IP_FOREIGN = MONEY_WORLD_LEGAL_ENTITY_IDS.ip3;

const actor = (role: Role): Actor => ({
  userId: ME, fullName: role, role, locale: 'ru', sessionId: 's', deviceId: null,
  locationId: role === 'point_manager' || role === 'cex_receiver' || role === 'warehouse_receiver' ? OWN : null,
  servedLocationIds: role === 'cash_manager' ? [OWN] : [], legalEntityIds: role === 'ip_accountant' ? [IP_OWN] : [],
});
const own: PermissionScope = { locationId: OWN, legalEntityId: IP_OWN, authorUserId: ME };
const foreign: PermissionScope = { locationId: FOREIGN, legalEntityId: IP_FOREIGN, authorUserId: OTHER };

type Cell = 'yes' | 'scoped' | '-';
// столбцы: chief, ip, pm, cashman, purchaser, cex, wh
const ROLES: Role[] = ['chief_accountant', 'ip_accountant', 'point_manager', 'cash_manager', 'purchaser', 'cex_receiver', 'warehouse_receiver'];
const M: Partial<Record<Permission, Cell[]>> = {
  'money.refs.manage':          ['-',   '-',      '-',      '-',      '-',      '-', '-'],
  'money.refs.view':            ['yes', 'scoped', '-',      '-',      '-',      '-', '-'],
  'money.articles.manage':      ['yes', '-',      '-',      '-',      '-',      '-', '-'],
  'cash.shift.work':            ['-',   '-',      'scoped', '-',      '-',      '-', '-'],
  'cash.countersign':           ['-',   '-',      'scoped', 'scoped', '-',      '-', '-'],
  'cash.report.check':          ['yes', '-',      '-',      '-',      '-',      '-', '-'],
  'cash.report.closed_edit':    ['-',   '-',      '-',      '-',      '-',      '-', '-'],
  'cash.pickup.create':         ['-',   '-',      '-',      'scoped', '-',      '-', '-'],
  'cash.pickup.confirm':        ['-',   '-',      'scoped', '-',      '-',      '-', '-'],
  'cash.handover.accept':       ['yes', '-',      '-',      '-',      '-',      '-', '-'],
  'cash.manager_expense':       ['-',   '-',      '-',      'yes',    '-',      '-', '-'],
  'founder.payout.create':      ['yes', '-',      '-',      '-',      '-',      '-', '-'],
  'advance.receive':            ['-',   '-',      '-',      '-',      'scoped', '-', '-'],
  'payment_request.create':     ['yes', '-',      'scoped', '-',      'scoped', '-', '-'],
  'payment_request.mark_sent':  ['yes', 'scoped', '-',      '-',      '-',      '-', '-'],
  'bank.work':                  ['yes', 'scoped', '-',      '-',      '-',      '-', '-'],
  'bank.week.reopen':           ['-',   '-',      '-',      '-',      '-',      '-', '-'],
  'payroll.timesheet.work':     ['yes', '-',      'scoped', '-',      '-',      'scoped', 'scoped'],
  'payroll.timesheet.close':    ['-',   '-',      'scoped', '-',      '-',      'scoped', 'scoped'],
  'payroll.sheet.check':        ['yes', '-',      '-',      '-',      '-',      '-', '-'],
  'payroll.sheet.approve':      ['-',   '-',      '-',      '-',      '-',      '-', '-'],
  'payroll.official.import':    ['yes', 'scoped', '-',      '-',      '-',      '-', '-'],
  'hr.docs.view':               ['yes', 'scoped', '-',      '-',      '-',      '-', '-'],
  'hr.mvd.mark':                ['yes', 'scoped', '-',      '-',      '-',      '-', '-'],
};
const rows = Object.entries(M).flatMap(([perm, cells]) => ROLES.map((role, i) => [perm as Permission, role, cells![i]] as const));

describe('can(): права второго круга (M.5) — свой / чужой по области', () => {
  it.each(rows)('%s × %s = %s', (perm, role, cell) => {
    const a = actor(role);
    if (cell === 'yes') {
      expect(can(a, perm, own)).toBe(true);
      expect(can(a, perm, foreign)).toBe(true);
    } else if (cell === 'scoped') {
      expect(can(a, perm, own), 'свой').toBe(true);
      expect(can(a, perm, foreign), 'чужой').toBe(false);
      expect(can(a, perm, {}), 'без области').toBe(false);
    } else {
      expect(can(a, perm, own)).toBe(false);
      expect(can(a, perm, foreign)).toBe(false);
    }
  });

  it('учредитель проходит каждое новое право (M-2: действие пустующей роли)', () => {
    const founder = actor('admin');
    for (const perm of PERMISSIONS) expect(can(founder, perm, { ...own, authorUserId: OTHER }), perm).toBe(true);
  });

  it('автор не делает шагов своего утверждения, даже учредитель; чужое утверждение — делает', () => {
    expect(can(actor('admin'), 'approval.final', { authorUserId: ME })).toBe(false);
    expect(can(actor('chief_accountant'), 'approval.check', { authorUserId: ME })).toBe(false);
    expect(can(actor('admin'), 'approval.final', { authorUserId: OTHER })).toBe(true);
    expect(can(actor('chief_accountant'), 'approval.check', { authorUserId: OTHER })).toBe(true);
    for (const role of ['ip_accountant', 'point_manager', 'cash_manager', 'purchaser'] as Role[]) {
      expect(can(actor(role), 'approval.check', { authorUserId: OTHER }), role).toBe(false);
      expect(can(actor(role), 'approval.final', { authorUserId: OTHER }), role).toBe(false);
    }
    expect(can(actor('chief_accountant'), 'approval.final', { authorUserId: OTHER })).toBe(false);
  });

  it('получатель выплаты учредителю не подтверждает её, второй учредитель — подтверждает', () => {
    expect(can(actor('admin'), 'founder.payout.confirm', { payeeUserId: ME })).toBe(false);
    expect(can(actor('admin'), 'founder.payout.confirm', { payeeUserId: OTHER })).toBe(true);
    expect(can(actor('chief_accountant'), 'founder.payout.confirm', { payeeUserId: OTHER })).toBe(false);
  });

  it('менеджер кассы без обслуживаемых точек не снимает кассу нигде', () => {
    const none = { ...actor('cash_manager'), servedLocationIds: [] };
    expect(can(none, 'cash.pickup.create', own)).toBe(false);
  });
});
