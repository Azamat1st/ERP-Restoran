import { describe, expect, it } from 'vitest';
import type { Actor, Role } from '@/domain/platform/types';
import { can, type Permission } from './index';

// Матрица §4, переписанная из спецификации: yes — роль может везде; own — только своя точка; stock — склады и цеха;
// resp — если ответственный; '-' — нельзя. Админ проходит всё (кроме «автор входящего не принимает его»).
type Cell = 'yes' | 'own' | 'stock' | 'resp' | '-';
const STAFF: Exclude<Role, 'admin'>[] = ['purchaser', 'point_manager', 'cex_receiver', 'warehouse_receiver'];
/** Права первого круга; права второго круга (деньги и зарплата) — в moneyRoles.test.ts. */
const M: Partial<Record<Permission, [Cell, Cell, Cell, Cell]>> = {
  //                        purchaser  pm     cex    wh
  'purchase.create':        ['yes',    '-',   '-',   '-'],
  'receipt.confirm':        ['-',      'own', 'own', 'own'],
  'request.create':         ['-',      'own', 'own', 'own'],
  'request.pick':           ['-',      'own', 'own', 'own'],
  'transfer.create':        ['-',      'own', 'own', 'own'],
  'supplier_return.create': ['-',      '-',   'own', 'own'],
  'issue.create':           ['-',      '-',   'own', 'own'],
  'output.create':          ['-',      '-',   'own', '-'],
  'write_off.create':       ['-',      'own', 'own', 'own'],
  'inventory.run':          ['-',      'own', 'own', 'own'],
  'balances.view':          ['stock',  'own', 'own', 'own'],
  'tasks.work':             ['yes',    '-',   '-',   '-'],
  'tasks.cancel':           ['-',      '-',   '-',   '-'],
  'min_stock.set':          ['yes',    '-',   '-',   '-'],
  'catalog.manage':         ['-',      '-',   '-',   '-'],
  'catalog.quick_add':      ['yes',    '-',   '-',   '-'],
  'users.manage':           ['-',      '-',   '-',   '-'],
  'settings.manage':        ['-',      '-',   '-',   '-'],
  'alerts.resolve':         ['-',      '-',   '-',   '-'],
  'alerts.explain':         ['resp',   'resp', 'resp', 'resp'],
  'document.admin_fix':     ['-',      '-',   '-',   '-'],
  'journal.view_all':       ['-',      '-',   '-',   '-'],
  'reports.view':           ['-',      '-',   '-',   '-'],
  'feedback.submit':        ['yes',    'yes', 'yes', 'yes'],
  'feedback.manage':        ['-',      '-',   '-',   '-'],
};
const OWN = '00000000-0000-4000-8000-000000000001';
const FOREIGN = '00000000-0000-4000-8000-000000000002';
const actor = (role: Role): Actor => ({
  userId: `u-${role}`, fullName: role, role, locationId: role === 'admin' || role === 'purchaser' ? null : OWN,
  locale: 'ru', sessionId: 's', deviceId: null,
});
const rows = Object.entries(M).flatMap(([perm, cells]) => STAFF.map((role, i) => [perm as Permission, role, cells[i]] as const));

describe('can(): матрица §4 — каждое право × каждая роль × своя / чужая точка', () => {
  it.each(rows)('%s × %s = %s', (perm, role, cell) => {
    const a = actor(role);
    const own = { locationId: OWN, locationType: 'warehouse' as const };
    const foreign = { locationId: FOREIGN, locationType: 'restaurant' as const };
    if (cell === 'yes') {
      expect(can(a, perm, own)).toBe(true);
      expect(can(a, perm, foreign)).toBe(true);
    } else if (cell === 'own') {
      expect(can(a, perm, own)).toBe(true);
      expect(can(a, perm, foreign)).toBe(false);
      expect(can(a, perm)).toBe(false);
    } else if (cell === 'stock') {
      expect(can(a, perm, { locationId: FOREIGN, locationType: 'cex' })).toBe(true);
      expect(can(a, perm, foreign)).toBe(false);
    } else if (cell === 'resp') {
      expect(can(a, perm, { responsibleUserId: a.userId })).toBe(true);
      expect(can(a, perm, { responsibleUserId: 'someone-else' })).toBe(false);
    } else {
      expect(can(a, perm, own)).toBe(false);
      expect(can(a, perm, foreign)).toBe(false);
    }
  });

  it.each(Object.keys(M) as Permission[])('админ проходит %s на любой точке', (perm) => {
    expect(can(actor('admin'), perm, { locationId: FOREIGN, locationType: 'restaurant' })).toBe(true);
    expect(can(actor('admin'), perm)).toBe(true);
  });

  it('автор входящего не принимает его — и админ тоже', () => {
    expect(can(actor('admin'), 'receipt.confirm', { locationId: FOREIGN, authorUserId: 'u-admin' })).toBe(false);
    expect(can(actor('warehouse_receiver'), 'receipt.confirm', { locationId: OWN, authorUserId: 'u-warehouse_receiver' })).toBe(false);
    expect(can(actor('warehouse_receiver'), 'receipt.confirm', { locationId: OWN, authorUserId: 'u-purchaser' })).toBe(true);
  });
});
