import { createHmac, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { employeeDebtEntries, timesheetEntries, users } from '@/db/schema';
import { approvalVacancy } from '@/domain/money';
import { ConfigError, loadConfig } from '@/domain/platform';
import { makePayrollWorld, type PayrollWorld } from '@/testkit/payrollWorld';
import { makeWorld, resetDb, type World } from '@/testkit';
import {
  addEmployeeDebtInternal, decideEmployeeRequest, employeeDebtBalance, getEmployee, recordTimesheet, requestEmployeeChange, submitEmployee, transferEmployee,
  type HireInput,
} from './index';
import { hashSecret } from './shared';

// Починка по ревью таска 07: границы, которые одной проверкой права по точке не закрываются.
let w: World;
let pw: PayrollWorld;
beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  w.setNow(new Date('2026-12-04T07:00:00Z'));
  pw = await makePayrollWorld(w);
});

const hire = (over: Partial<HireInput> = {}): HireInput => ({ idempotencyKey: randomUUID(), fullName: '[демо] Новый', phone: '+7 911 111-11-11', position: 'Повар',
  employment: 'unofficial', locationId: w.loc.rest1, hireDate: '2026-12-05', ...over });
const tx = <T>(fn: Parameters<ReturnType<typeof getDb>['transaction']>[0]) => getDb().transaction(fn) as Promise<T>;
const sys = () => ({ now: new Date('2026-12-04T07:00:00Z') });

describe('табель: только свои сотрудники точки', () => {
  it('управляющий точки A не пишет часы сотруднику точки B под своей точкой', async () => {
    const r = await recordTimesheet(w.ctx.rest1, { idempotencyKey: randomUUID(), locationId: w.loc.rest1, workDate: '2026-12-03',
      entries: [{ employeeId: pw.unofficial, shifts: 1, hours: 8 }, { employeeId: pw.other, shifts: 1, hours: 8 }] });
    expect(!r.ok && r.error).toMatchObject({ code: 'FORBIDDEN', messageKey: 'payroll.err.employeeNotAssigned' });
    expect(await getDb().select().from(timesheetEntries)).toHaveLength(0);
  });
});

describe('хэш карты и паспорта', () => {
  it('HMAC-SHA256 с ключом окружения, пробелы и регистр не важны', () => {
    const expected = createHmac('sha256', 'test-payroll-hash-key-0123456789').update('86001111').digest('hex');
    expect(hashSecret('8600 1111')).toBe(expected);
    expect(hashSecret(' ')).toBeNull();
  });

  it('в production без PAYROLL_HASH_KEY конфигурация не собирается', () => {
    // Ключ кадровых файлов задан: отказ называет именно PAYROLL_HASH_KEY, а не соседний обязательный ключ.
    const hrFilesKey = Buffer.from('test-hr-files-key-0123456789abcd').toString('base64');
    const env = { DATABASE_URL: 'postgresql://x', APP_URL: 'http://localhost:3000', NODE_ENV: 'production', HR_FILES_KEY: hrFilesKey };
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow(/PAYROLL_HASH_KEY/);
    expect(loadConfig({ ...env, PAYROLL_HASH_KEY: '0123456789abcdef' }).payrollHashKey).toBe('0123456789abcdef');
  });
});

describe('заявка на приём: привязка, ИП, оформление', () => {
  it('привязка учётки и работника из заявки — только с правом связи; управляющий получает FORBIDDEN', async () => {
    const byManager = await submitEmployee(w.ctx.rest1, hire({ userId: w.ctx.purchaser.actor.userId }));
    expect(!byManager.ok && byManager.error.code).toBe('FORBIDDEN');
    const workerByManager = await submitEmployee(w.ctx.rest1, hire({ workerId: w.workers.rest1Worker.id }));
    expect(!workerByManager.ok && workerByManager.error.code).toBe('FORBIDDEN');
    expect((await submitEmployee(w.ctx.chief, hire({ userId: w.ctx.purchaser.actor.userId }))).ok).toBe(true);
  });

  it('управляющий не оформляет официального; несуществующий ИП — NOT_FOUND', async () => {
    const official = await submitEmployee(w.ctx.rest1, hire({ employment: 'official', employerLegalEntityId: randomUUID() }));
    expect(!official.ok && official.error.code).toBe('FORBIDDEN');
    const missing = await submitEmployee(w.ctx.chief, hire({ employment: 'official', employerLegalEntityId: randomUUID() }));
    expect(!missing.ok && missing.error).toMatchObject({ code: 'NOT_FOUND', messageKey: 'payroll.err.employerNotFound' });
    const patch = await requestEmployeeChange(w.ctx.admin, { idempotencyKey: randomUUID(), employeeId: pw.official, kind: 'conditions', patch: { employerLegalEntityId: randomUUID() } });
    expect(!patch.ok && patch.error.code).toBe('NOT_FOUND');
  });
});

describe('два шага заявки: один человек — один шаг', () => {
  const request = async () => {
    const r = await submitEmployee(w.ctx.rest1, hire());
    if (!r.ok) throw new Error(r.error.code);
    return r.data.requestId;
  };

  it('при живом гл. бухгалтере учредитель не проходит и проверку, и подтверждение; флаг пустующей роли ложный', async () => {
    const requestId = await request();
    expect((await decideEmployeeRequest(w.ctx.admin, { requestId, decision: 'check' })).ok).toBe(true);
    const second = await decideEmployeeRequest(w.ctx.admin, { requestId, decision: 'approve' });
    expect(!second.ok && second.error).toMatchObject({ code: 'FORBIDDEN', messageKey: 'payroll.err.noOwnStep' });
    // второй учредитель подтверждает; роль гл. бухгалтера не пустовала
    expect((await decideEmployeeRequest(w.ctx.admin2, { requestId, decision: 'approve' })).ok).toBe(true);
    const { listEmployeeRequests } = await import('./index');
    const rows = await listEmployeeRequests(w.ctx.admin, { status: ['approved'] });
    expect(rows.ok && rows.data.find((r) => r.id === requestId)?.roleVacant).toBe(false);
  });

  it('гл. бухгалтера нет — учредитель проходит оба шага, и это помечено', async () => {
    await getDb().update(users).set({ isActive: false }).where(eq(users.id, w.ctx.chief.actor.userId));
    const requestId = await request();
    expect((await decideEmployeeRequest(w.ctx.admin, { requestId, decision: 'approve' })).ok).toBe(true);
    const { listEmployeeRequests } = await import('./index');
    const rows = await listEmployeeRequests(w.ctx.admin, { status: ['approved'] });
    expect(rows.ok && rows.data.find((r) => r.id === requestId)?.roleVacant).toBe(true);
  });

  it('общее правило пустующей роли живёт в money: роль пустует только у учредителя без гл. бухгалтера', async () => {
    const stand = (ctx: typeof w.ctx.admin) => tx<{ chiefVacant: boolean; soleFounder: boolean }>((t) => approvalVacancy(t, ctx.actor));
    expect(await stand(w.ctx.admin)).toEqual({ chiefVacant: false, soleFounder: false });
    await getDb().update(users).set({ isActive: false }).where(eq(users.id, w.ctx.chief.actor.userId));
    expect((await stand(w.ctx.admin)).chiefVacant).toBe(true);
    expect(await stand(w.ctx.rest1)).toEqual({ chiefVacant: false, soleFounder: false });
  });
});

describe('карточка и даты', () => {
  it('управляющему и бухгалтеру по ИП — только текущее назначение, учредителю — вся история точек', async () => {
    const moved = await transferEmployee(w.ctx.admin, { idempotencyKey: randomUUID(), employeeId: pw.unofficial, toLocationId: w.loc.rest2, fromMonth: '2027-01' });
    expect(moved.ok).toBe(true);
    const seen = async (ctx: typeof w.ctx.admin, id: string) => {
      const r = await getEmployee(ctx, { employeeId: id });
      return r.ok ? r.data.assignments : [];
    };
    expect(await seen(w.ctx.admin, pw.unofficial)).toHaveLength(2);
    expect(await seen(w.ctx.rest1, pw.unofficial)).toEqual([expect.objectContaining({ locationId: w.loc.rest1 })]);
    expect(await seen(w.ctx.ipacc, pw.official)).toHaveLength(1);
  });

  it('ставка задним числом отклоняется, с 1-го числа текущего месяца — принимается', async () => {
    const past = await requestEmployeeChange(w.ctx.admin, { idempotencyKey: randomUUID(), employeeId: pw.unofficial, kind: 'rate',
      rate: { kind: 'day', amount: 3_000_00, effectiveFrom: '2026-11-30' } });
    expect(!past.ok && past.error).toMatchObject({ code: 'VALIDATION', fields: { effectiveFrom: 'payroll.err.ratePast' } });
    const first = await requestEmployeeChange(w.ctx.admin, { idempotencyKey: randomUUID(), employeeId: pw.unofficial, kind: 'rate',
      rate: { kind: 'day', amount: 3_000_00, effectiveFrom: '2026-12-01' } });
    expect(first.ok).toBe(true);
  });
});

describe('долги: гашение и повтор без источника', () => {
  it('гашение больше долга — VALIDATION, баланс не уходит в минус', async () => {
    await tx((t) => addEmployeeDebtInternal(t, sys(), { employeeId: pw.unofficial, kind: 'loan', amount: 100_00, idempotencyKey: randomUUID() }));
    await expect(tx((t) => addEmployeeDebtInternal(t, sys(), { employeeId: pw.unofficial, kind: 'offset', amount: 100_01, idempotencyKey: randomUUID() })))
      .rejects.toMatchObject({ error: { code: 'VALIDATION', messageKey: 'payroll.err.exceedsDebt' } });
    await tx((t) => addEmployeeDebtInternal(t, sys(), { employeeId: pw.unofficial, kind: 'write_off', amount: 100_00, idempotencyKey: randomUUID() }));
    expect(await tx((t) => employeeDebtBalance(t, pw.unofficial))).toBe(0);
  });

  it('без источника нужен ключ; повтор по ключу не пишет строку заново', async () => {
    await expect(tx((t) => addEmployeeDebtInternal(t, sys(), { employeeId: pw.unofficial, kind: 'loan', amount: 50_00 })))
      .rejects.toMatchObject({ error: { code: 'VALIDATION', messageKey: 'payroll.err.keyRequired' } });
    const key = randomUUID();
    const first = await tx<{ created: boolean }>((t) => addEmployeeDebtInternal(t, sys(), { employeeId: pw.unofficial, kind: 'loan', amount: 50_00, idempotencyKey: key }));
    const again = await tx<{ created: boolean }>((t) => addEmployeeDebtInternal(t, sys(), { employeeId: pw.unofficial, kind: 'loan', amount: 50_00, idempotencyKey: key }));
    expect([first.created, again.created]).toEqual([true, false]);
    expect(await getDb().select().from(employeeDebtEntries)).toHaveLength(1);
  });
});
