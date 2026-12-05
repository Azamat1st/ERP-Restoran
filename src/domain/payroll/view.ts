// Видимость зарплаты по ролям (M.3.8): единственное место решения «что видит роль». Урезание — здесь, при сборке ответа;
// экран только рисует то, что осталось (R19i: «не видно даже прямой ссылкой»).
import type { Actor, Id } from '@/domain/platform/types';
import type { EmployeeCard, EmploymentKind, PayrollView, RateInfo } from './types';

export type ViewSubject = { employment: EmploymentKind; employerLegalEntityId: Id | null; locationId: Id | null };

/**
 * full — учредитель и гл. бухгалтер; official — бух. по ИП: только официальные сотрудники своих ИП;
 * to_pay — управляющий: сотрудники своей точки без ставок и начислений; null — остальные (у сотрудника входа нет, ТЗ:46).
 */
export function payrollView(actor: Actor, employee: ViewSubject): PayrollView | null {
  switch (actor.role) {
    case 'admin':
    case 'chief_accountant':
      return 'full';
    case 'ip_accountant':
      return employee.employment === 'official' && employee.employerLegalEntityId !== null
        && (actor.legalEntityIds ?? []).includes(employee.employerLegalEntityId) ? 'official' : null;
    case 'point_manager':
      return actor.locationId !== null && employee.locationId === actor.locationId ? 'to_pay' : null;
    default:
      return null;
  }
}

export type EmployeeRowData = Omit<EmployeeCard, 'currentRate' | 'view' | 'isMixedRate'> & { rates: readonly RateInfo[]; currentRate: RateInfo | null };

/** Проекция карточки под вид: ставки и «смешанная» — только `full`; у `to_pay` нет ИП, гражданства и условий; хэши наружу не выходят никогда. */
export function projectEmployee(row: EmployeeRowData, view: PayrollView): EmployeeCard {
  const base = { id: row.id, fullName: row.fullName, phone: row.phone, position: row.position, employment: row.employment, status: row.status,
    locationId: row.locationId, hireDate: row.hireDate, userId: row.userId, workerId: row.workerId, view };
  if (view === 'full') {
    const kinds = new Set(row.rates.map((r) => r.kind));
    return { ...base, employerLegalEntityId: row.employerLegalEntityId, citizenship: row.citizenship, workBasis: row.workBasis,
      conditions: row.conditions, currentRate: row.currentRate, isMixedRate: kinds.size > 1 };
  }
  if (view === 'official') {
    return { ...base, employerLegalEntityId: row.employerLegalEntityId, citizenship: row.citizenship, workBasis: row.workBasis,
      conditions: null, currentRate: null };
  }
  return { ...base, employerLegalEntityId: null, citizenship: null, workBasis: null, conditions: null, currentRate: null };
}
