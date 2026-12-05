// Зарплатная часть мира тестов (второй круг, M14): три сотрудника через настоящие команды. `world.ts` не трогаем (С29):
// тест зовёт `makePayrollWorld(w)` после `makeWorld()`.
import { randomUUID } from 'node:crypto';
import { decideEmployeeRequest, submitEmployee } from '@/domain/payroll';
import type { Id } from '@/domain/platform/types';
import { MONEY_WORLD_LEGAL_ENTITY_IDS } from './moneyWorld';
import type { World } from './world';

export type PayrollWorld = {
  /** Официальный сотрудник rest1, ИП-1, оклад 60 000 ₽ с 2026-12-01. */
  official: Id;
  /** Неофициальный сотрудник rest1, ставка «день» 2 500 ₽. */
  unofficial: Id;
  /** Неофициальный сотрудник rest2, ставка «смена» 1 800 ₽. */
  other: Id;
  /** Официальный сотрудник ИП-3 (rest2): его видит только `ipacc2`. */
  ip3Official: Id;
};

const must = <T>(r: { ok: true; data: T } | { ok: false; error: { code: string; messageKey: string } }): T => {
  if (!r.ok) throw new Error(`payrollWorld: ${r.error.code} ${r.error.messageKey}`);
  return r.data;
};

/** Имена — видимые заготовки «[демо]»; ставки и телефоны выдуманные, для проверки арифметики. */
export async function makePayrollWorld(w: World): Promise<PayrollWorld> {
  const hire = async (a: { name: string; phone: string; position: string; employment: 'official' | 'unofficial'; locationId: Id; ip?: Id;
    rate: { kind: 'monthly' | 'day' | 'shift'; amount: number } }) => {
    const sent = must(await submitEmployee(w.ctx.chief, { idempotencyKey: randomUUID(), fullName: a.name, phone: a.phone, position: a.position,
      employment: a.employment, locationId: a.locationId, employerLegalEntityId: a.ip ?? null, hireDate: '2026-12-01',
      rate: { ...a.rate, effectiveFrom: '2026-12-01' } }));
    must(await decideEmployeeRequest(w.ctx.admin, { requestId: sent.requestId, decision: 'approve' }));
    return sent.employeeId;
  };
  const official = await hire({ name: '[демо] Сотрудник официальный', phone: '+7 900 000-00-01', position: 'Повар', employment: 'official',
    locationId: w.loc.rest1, ip: MONEY_WORLD_LEGAL_ENTITY_IDS.ip1, rate: { kind: 'monthly', amount: 60_000_00 } });
  const unofficial = await hire({ name: '[демо] Сотрудник неофициальный', phone: '+7 900 000-00-02', position: 'Официант', employment: 'unofficial',
    locationId: w.loc.rest1, rate: { kind: 'day', amount: 2_500_00 } });
  const other = await hire({ name: '[демо] Сотрудник второй точки', phone: '+7 900 000-00-03', position: 'Бариста', employment: 'unofficial',
    locationId: w.loc.rest2, rate: { kind: 'shift', amount: 1_800_00 } });
  const ip3Official = await hire({ name: '[демо] Сотрудник ИП-3', phone: '+7 900 000-00-04', position: 'Кассир', employment: 'official',
    locationId: w.loc.rest2, ip: MONEY_WORLD_LEGAL_ENTITY_IDS.ip3, rate: { kind: 'monthly', amount: 50_000_00 } });
  return { official, unofficial, other, ip3Official };
}
