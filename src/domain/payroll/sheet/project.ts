// Проекция ведомости по роли (M.3.8, M-77): единственное место, где решается, какие колонки и итоги видит роль.
// У урезанных видов лишних ключей нет вообще — не «null», а отсутствие, чтобы они не уехали в выгрузку и на экран.
import type { Actor } from '@/domain/platform/types';
import { payrollView } from '../view';
import type { PayrollView } from '../types';
import type { FullSheetRow, SheetFilter, SheetRow, SheetTiles } from './types';

/** Вид роли для строки; `null` — строки роль не видит вовсе. */
export function viewOfRow(actor: Actor, row: Pick<FullSheetRow, 'employment' | 'employerLegalEntityId' | 'locationId'>): PayrollView | null {
  return payrollView(actor, { employment: row.employment, employerLegalEntityId: row.employerLegalEntityId, locationId: row.locationId });
}

export function projectSheetRow(row: FullSheetRow, view: PayrollView): SheetRow {
  const base = { employeeId: row.employeeId, fullName: row.fullName, position: row.position, locationId: row.locationId, workedDays: row.workedDays, normDays: row.normDays };
  if (view === 'full') {
    return { ...base, view, employment: row.employment, employerLegalEntityId: row.employerLegalEntityId, rateLabel: row.rateLabel, isMixedRate: row.isMixedRate,
      shifts: row.shifts, hours: row.hours, pieces: row.pieces, accrued: row.accrued, adjustments: row.adjustments, advances: row.advances,
      cardPlanned: row.cardPlanned, cardPaid: row.cardPaid, cashPart: row.cashPart, cashPaid: row.cashPaid, paid: row.paid, debtStart: row.debtStart,
      offset: row.offset, carry: row.carry, toPay: row.toPay, incomplete: row.incomplete };
  }
  if (view === 'official') {
    return { ...base, view, employerLegalEntityId: row.employerLegalEntityId, cardPlanned: row.cardPlanned, cardPaid: row.cardPaid, advancesCard: row.advancesCard };
  }
  return { ...base, view, advances: row.advances, debtStart: row.debtStart, offset: row.offset, carry: row.carry, toPay: row.toPay };
}

/** Фильтры доски; фильтр по скрытой от роли колонке не действует (иначе он выдаёт значение по одному биту). */
export function passesFilter(row: FullSheetRow, view: PayrollView, filter: SheetFilter | undefined): boolean {
  if (!filter) return true;
  const seesDebt = view === 'full' || view === 'to_pay';
  switch (filter) {
    case 'to_pay': return view === 'official' || row.toPay > 0;
    case 'has_debt': return !seesDebt || row.debtStart > 0;
    case 'no_accrual': return view !== 'full' || row.accrued === 0;
    case 'awaiting_official': return view !== 'full' || row.cardPlanned - row.cardPaid > 0;
    default: return true;
  }
}

const sum = <T>(items: readonly T[], pick: (x: T) => number): number => items.reduce((s, x) => s + pick(x), 0);

/** Плитки по видимым строкам; «N из M сотрудников» — у скольких начислено > 0. */
export function buildTiles(rows: readonly SheetRow[], view: PayrollView): SheetTiles {
  if (view === 'full') {
    const full = rows.filter((r): r is Extract<SheetRow, { view: 'full' }> => r.view === 'full');
    return { view, accrued: sum(full, (r) => r.accrued), advances: sum(full, (r) => r.advances), paid: sum(full, (r) => r.paid),
      remaining: sum(full, (r) => r.toPay), carry: sum(full, (r) => r.carry), counted: full.filter((r) => r.accrued > 0).length, total: full.length };
  }
  if (view === 'official') {
    const own = rows.filter((r): r is Extract<SheetRow, { view: 'official' }> => r.view === 'official');
    return { view, cardPlanned: sum(own, (r) => r.cardPlanned), cardPaid: sum(own, (r) => r.cardPaid), advancesCard: sum(own, (r) => r.advancesCard), total: own.length };
  }
  const mine = rows.filter((r): r is Extract<SheetRow, { view: 'to_pay' }> => r.view === 'to_pay');
  return { view, advances: sum(mine, (r) => r.advances), remaining: sum(mine, (r) => r.toPay), total: mine.length };
}
