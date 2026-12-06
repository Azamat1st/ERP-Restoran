import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { alerts, employeeAssignments, employeeRates, employees } from '@/db/schema';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import {
  cancelTransfer, decideEmployeeRequest, linkEmployeeAccount, listRateArchive, requestEmployeeChange, resubmitEmployeeRequest,
  submitEmployee, transferEmployee, type HireInput,
} from './index';

let w: World;
let pw: PayrollWorld;
const T0 = new Date('2026-12-04T07:00:00Z'); // 12:00 в Ташкенте
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(T0);
  pw = await makePayrollWorld(w);
});

const hire = (over: Partial<HireInput> = {}): HireInput => ({ idempotencyKey: randomUUID(), fullName: '[демо] Новый', phone: '+7 911 111-11-11', position: 'Повар',
  employment: 'unofficial', locationId: w.loc.rest1, hireDate: '2026-12-05', rate: { kind: 'day', amount: 2_000_00, effectiveFrom: '2026-12-05' }, ...over });
const sent = async (ctx = w.ctx.rest1, over: Partial<HireInput> = {}) => {
  const r = await submitEmployee(ctx, hire(over));
  if (!r.ok) throw new Error(`${r.error.code} ${r.error.messageKey}`);
  return r.data;
};

describe('заявка на приём: права и повтор', () => {
  it('управляющий добавляет в свою точку; чужая точка, офис и роли без права — FORBIDDEN', async () => {
    expect((await submitEmployee(w.ctx.rest1, hire())).ok).toBe(true);
    for (const [ctx, locationId] of [[w.ctx.rest1, w.loc.rest2], [w.ctx.rest1, null], [w.ctx.rest2, w.loc.rest1], [w.ctx.purchaser, w.loc.rest1],
      [w.ctx.cashman, w.loc.rest1], [w.ctx.warehouse, w.loc.warehouse], [w.ctx.ipacc, w.loc.rest1]] as const) {
      const r = await submitEmployee(ctx, hire({ locationId }));
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
  });

  it('повтор ключа тем же автором — та же заявка и одна карточка; чужой автор с тем же ключом — CONFLICT', async () => {
    const key = randomUUID();
    const a = await submitEmployee(w.ctx.rest1, hire({ idempotencyKey: key }));
    const b = await submitEmployee(w.ctx.rest1, hire({ idempotencyKey: key }));
    expect(a.ok && b.ok && a.data.requestId === b.data.requestId && b.replayed).toBe(true);
    expect((await getDb().select().from(employees).where(eq(employees.fullName, '[демо] Новый')))).toHaveLength(1);
    const other = await submitEmployee(w.ctx.chief, hire({ idempotencyKey: key }));
    expect(!other.ok && other.error).toMatchObject({ code: 'CONFLICT', messageKey: 'ledger.idempotencyKeyTaken' });
  });

  it('официальному нужен ИП, иностранец неофициально — отказ', async () => {
    const noIp = await submitEmployee(w.ctx.chief, hire({ employment: 'official' }));
    expect(!noIp.ok && noIp.error.fields).toMatchObject({ employerLegalEntityId: 'payroll.err.employerRequired' });
    const foreign = await submitEmployee(w.ctx.chief, hire({ citizenship: 'Узбекистан' }));
    expect(!foreign.ok && foreign.error.fields).toMatchObject({ employment: 'payroll.err.foreignOfficialOnly' });
  });
});

describe('два шага: гл. бухгалтер → учредитель', () => {
  it('заявка управляющего ждёт проверки; учредитель с гл. бухгалтером в штате не подтверждает с пропуском шага', async () => {
    const s = await sent();
    expect(s.status).toBe('submitted');
    const early = await decideEmployeeRequest(w.ctx.admin, { requestId: s.requestId, decision: 'approve' });
    expect(!early.ok && early.error.messageKey).toBe('payroll.err.requestState');
    expect((await decideEmployeeRequest(w.ctx.chief, { requestId: s.requestId, decision: 'check' })).ok).toBe(true);
    expect((await decideEmployeeRequest(w.ctx.admin, { requestId: s.requestId, decision: 'approve' })).ok).toBe(true);
    const [emp] = await getDb().select().from(employees).where(eq(employees.id, s.employeeId));
    expect(emp.status).toBe('active');
    expect(await getDb().select().from(employeeRates).where(eq(employeeRates.employeeId, s.employeeId))).toHaveLength(1);
  });

  it('автор не делает шага своей заявки; управляющий и гл. бухгалтер не подтверждают', async () => {
    const s = await sent();
    const own = await decideEmployeeRequest(w.ctx.rest1, { requestId: s.requestId, decision: 'check' });
    expect(!own.ok && own.error.code).toBe('FORBIDDEN');
    expect(own).toMatchObject({ ok: false, error: { messageKey: 'payroll.err.ownRequest' } });
    const chiefSent = await sent(w.ctx.chief);
    expect(chiefSent.status).toBe('checked');
    const noFinal = await decideEmployeeRequest(w.ctx.chief, { requestId: chiefSent.requestId, decision: 'approve' });
    expect(!noFinal.ok && noFinal.error.code).toBe('FORBIDDEN');
  });

  it('вернуть и отклонить — только с комментарием; возвращённую автор отправляет снова', async () => {
    const s = await sent();
    const bare = await decideEmployeeRequest(w.ctx.chief, { requestId: s.requestId, decision: 'return' });
    expect(!bare.ok && bare.error.fields).toMatchObject({ comment: 'errors.field.required' });
    expect((await decideEmployeeRequest(w.ctx.chief, { requestId: s.requestId, decision: 'return', comment: 'нет паспорта' })).ok).toBe(true);
    const back = await resubmitEmployeeRequest(w.ctx.rest1, { requestId: s.requestId });
    expect(back.ok && back.data.status).toBe('submitted');
    const rejected = await decideEmployeeRequest(w.ctx.admin, { requestId: s.requestId, decision: 'reject', comment: 'дубль' });
    expect(rejected.ok && rejected.data.status).toBe('rejected');
    const [emp] = await getDb().select().from(employees).where(eq(employees.id, s.employeeId));
    expect(emp.status).toBe('rejected');
  });

  it('единственный учредитель подтверждает и свою заявку, при двух учредителях автор не подтверждает', async () => {
    const own = await sent(w.ctx.admin);
    const second = await decideEmployeeRequest(w.ctx.admin, { requestId: own.requestId, decision: 'approve' });
    expect(!second.ok && second.error.code).toBe('FORBIDDEN');
    expect(second).toMatchObject({ ok: false, error: { messageKey: 'payroll.err.ownRequest' } });
    expect((await decideEmployeeRequest(w.ctx.admin2, { requestId: own.requestId, decision: 'approve' })).ok).toBe(true);
  });
});

describe('ставки «действует с» и архив', () => {
  it('учредитель меняет ставку сразу: старая остаётся в архиве, прошлое не переписывается', async () => {
    const r = await requestEmployeeChange(w.ctx.admin, { idempotencyKey: randomUUID(), employeeId: pw.official, kind: 'rate',
      rate: { kind: 'monthly', amount: 70_000_00, effectiveFrom: '2027-01-01' } });
    expect(r.ok && r.data.applied).toBe(true);
    const archive = await listRateArchive(w.ctx.chief, { employeeId: pw.official });
    expect(archive.ok && archive.data.map((x) => [x.rate.amount, x.isCurrent])).toEqual([[70_000_00, false], [60_000_00, true]]);
    await expect(getDb().update(employeeRates).set({ amount: 1 }).where(eq(employeeRates.employeeId, pw.official))).rejects.toThrow();
  });

  it('ставка гл. бухгалтера — заявка (проверена им), применяется после подтверждения; повтор ключа без дубля', async () => {
    const key = randomUUID();
    const input = { idempotencyKey: key, employeeId: pw.unofficial, kind: 'rate' as const, rate: { kind: 'day' as const, amount: 3_000_00, effectiveFrom: '2026-12-10' } };
    const a = await requestEmployeeChange(w.ctx.chief, input);
    const b = await requestEmployeeChange(w.ctx.chief, input);
    expect(a.ok && !a.data.applied && b.ok && b.replayed).toBe(true);
    expect(await getDb().select().from(employeeRates).where(eq(employeeRates.employeeId, pw.unofficial))).toHaveLength(1);
    expect((await decideEmployeeRequest(w.ctx.admin, { requestId: (a as { data: { requestId: string } }).data.requestId, decision: 'approve' })).ok).toBe(true);
    expect(await getDb().select().from(employeeRates).where(eq(employeeRates.employeeId, pw.unofficial))).toHaveLength(2);
  });

  it('управляющий предлагает ставку только своему сотруднику; чужому и без права — FORBIDDEN', async () => {
    const base = { idempotencyKey: randomUUID(), kind: 'rate' as const, rate: { kind: 'day' as const, amount: 1_00, effectiveFrom: '2026-12-10' } };
    expect((await requestEmployeeChange(w.ctx.rest1, { ...base, employeeId: pw.unofficial })).ok).toBe(true);
    const foreign = await requestEmployeeChange(w.ctx.rest1, { ...base, idempotencyKey: randomUUID(), employeeId: pw.other });
    expect(!foreign.ok && foreign.error.code).toBe('FORBIDDEN');
    const buyer = await requestEmployeeChange(w.ctx.purchaser, { ...base, idempotencyKey: randomUUID(), employeeId: pw.unofficial });
    expect(!buyer.ok && buyer.error.code).toBe('FORBIDDEN');
  });
});

describe('переводы с 1-го числа', () => {
  const move = (over: Partial<Parameters<typeof transferEmployee>[1]> = {}) => ({ idempotencyKey: randomUUID(), employeeId: pw.unofficial,
    toLocationId: w.loc.rest2, fromMonth: '2027-01', ...over });

  it('перевод учредителем: прошлый месяц за старой точкой, повтор ключа без дубля', async () => {
    const input = move();
    expect((await transferEmployee(w.ctx.admin, input)).ok).toBe(true);
    const again = await transferEmployee(w.ctx.admin, input);
    expect(again.ok && again.replayed).toBe(true);
    expect(await getDb().select().from(employeeAssignments).where(eq(employeeAssignments.employeeId, pw.unofficial))).toHaveLength(2);
    const { assignmentAt, assignmentsOf } = await import('./shared');
    const rows = (await getDb().transaction((tx) => assignmentsOf(tx, [pw.unofficial]))).get(pw.unofficial) ?? [];
    expect(assignmentAt(rows, '2026-12')?.locationId).toBe(w.loc.rest1);
    expect(assignmentAt(rows, '2027-01')?.locationId).toBe(w.loc.rest2);
  });

  it('прошлый месяц — VALIDATION; управляющий и гл. бухгалтер — заявкой; чужая роль — FORBIDDEN', async () => {
    const past = await transferEmployee(w.ctx.admin, move({ fromMonth: '2026-11' }));
    expect(!past.ok && past.error.fields).toMatchObject({ fromMonth: 'payroll.err.transferPast' });
    const viaRequest = await transferEmployee(w.ctx.rest1, move());
    expect(viaRequest.ok && viaRequest.data.applied).toBe(false);
    expect((await transferEmployee(w.ctx.cashman, move({ idempotencyKey: randomUUID() }))).ok).toBe(false);
  });

  it('до даты перевод отменяется (повтор ключа без дубля), после начала — CONFLICT', async () => {
    await transferEmployee(w.ctx.admin, move());
    const [future] = await getDb().select().from(employeeAssignments).where(and(eq(employeeAssignments.employeeId, pw.unofficial), eq(employeeAssignments.fromMonth, '2027-01')));
    const key = randomUUID();
    expect((await cancelTransfer(w.ctx.chief, { idempotencyKey: key, assignmentId: future.id })).ok).toBe(true);
    const again = await cancelTransfer(w.ctx.chief, { idempotencyKey: key, assignmentId: future.id });
    expect(again.ok && again.replayed).toBe(true);
    const manager = await cancelTransfer(w.ctx.rest1, { idempotencyKey: randomUUID(), assignmentId: future.id });
    expect(!manager.ok && manager.error.code).toBe('FORBIDDEN');
    w.setNow(new Date('2026-12-04T07:00:00Z'));
    await transferEmployee(w.ctx.admin, move({ fromMonth: '2026-12', toLocationId: null }));
    const [started] = await getDb().select().from(employeeAssignments).where(and(eq(employeeAssignments.employeeId, pw.unofficial), eq(employeeAssignments.fromMonth, '2026-12'), eq(employeeAssignments.locationId, w.loc.rest1)));
    const late = await cancelTransfer(w.ctx.admin, { idempotencyKey: randomUUID(), assignmentId: started.id });
    expect(!late.ok && late.error.messageKey).toBe('payroll.err.transferStarted');
  });
});

describe('«мёртвые души»', () => {
  const open = async () => (await getDb().select().from(alerts).where(eq(alerts.type, 'dead_soul')));

  it('одинаковый телефон — тревога с причиной; другой телефон — тихо; значения телефона в данных нет', async () => {
    await sent(w.ctx.rest1, { phone: '8 900 000 00 02' });
    const found = await open();
    expect(found).toHaveLength(1);
    expect(found[0].data).toMatchObject({ reason: 'phone', other: '[демо] Сотрудник неофициальный' });
    expect(JSON.stringify(found[0].data)).not.toContain('9000000002');
    await sent(w.ctx.rest1, { phone: '+7 922 222-22-22' });
    expect(await open()).toHaveLength(1);
  });

  it('карта и паспорт совпали у двух людей — две отдельные причины', async () => {
    await sent(w.ctx.chief, { phone: '+7 933 333-33-33', card: '8600 1111 2222 3333', passport: 'AB 1234567' });
    await sent(w.ctx.chief, { phone: '+7 944 444-44-44', card: '8600111122223333', passport: 'ab1234567' });
    expect((await open()).map((a) => a.data).map((d) => (d as { reason: string }).reason).sort()).toEqual(['card', 'passport']);
  });

  it('связь с учёткой и работником: один человек — одна карточка', async () => {
    const link = await linkEmployeeAccount(w.ctx.chief, { employeeId: pw.official, userId: w.ctx.purchaser.actor.userId, workerId: w.workers.rest1Worker.id });
    expect(link.ok).toBe(true);
    const dup = await linkEmployeeAccount(w.ctx.chief, { employeeId: pw.unofficial, workerId: w.workers.rest1Worker.id });
    expect(!dup.ok && dup.error).toMatchObject({ code: 'CONFLICT', messageKey: 'payroll.err.alreadyLinked' });
    const viaHire = await submitEmployee(w.ctx.chief, hire({ userId: w.ctx.purchaser.actor.userId }));
    expect(!viaHire.ok && viaHire.error.messageKey).toBe('payroll.err.alreadyLinked');
    const manager = await linkEmployeeAccount(w.ctx.rest1, { employeeId: pw.unofficial, userId: w.ctx.purchaser2.actor.userId });
    expect(!manager.ok && manager.error.code).toBe('FORBIDDEN');
  });
});
