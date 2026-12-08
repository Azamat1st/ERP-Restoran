// Экран учредителей (M-88 – M-90): типы блоков. Деньги — копейки; «нет данных» — null, а не ноль.
import type { Id, LocalDate, Money } from '@/domain/platform/types';
import type { TaskItem } from '../tasks';

export type FoundersFilters = { date?: LocalDate; locationId?: Id | null; legalEntityId?: Id | null };

export type PointRevenue = { locationId: Id; name: string; revenue: Money; plan: Money | null; reportStatus: string | null };
/** Чёрная карточка: выручка за день по сданным отчётам; к плану дня и к тому же дню прошлой недели. */
export type RevenueBlock = {
  date: LocalDate; total: Money; plan: Money | null; lastWeek: Money;
  /** Отклонение в процентах; null — не с чем сравнить (плана нет, прошлая неделя без выручки). */
  vsPlanPct: number | null; vsWeekPct: number | null; red: boolean;
};
export type FotTile = { month: string; accrued: Money; revenue: Money; pct: number | null; red: boolean };
export type CashTile = { total: Money; managerHeld: Money; red: boolean };
export type AccountsTile = { total: Money; lastStatement: LocalDate | null; red: boolean };
/** `prepaid` — свободная предоплата поставщикам («поставщик должен нам»), итог колонки «Предоплата» отчёта по ссылке плитки. */
export type DebtsTile = { supplier: Money; overdue: Money; red: boolean; prepaid: Money };
export type FoundersTiles = { fot: FotTile; cash: CashTile; accounts: AccountsTile; debts: DebtsTile };
export type DayRevenue = { date: LocalDate; revenue: Money; plan: Money | null };
export type PlanFactRow = { locationId: Id; name: string; plan: Money | null; fact: Money };
export type PlanFact = { month: string; rows: PlanFactRow[]; plan: Money | null; fact: Money };
export type FoundersDashboard = {
  date: LocalDate; revenue: RevenueBlock; tiles: FoundersTiles; points: PointRevenue[]; daily: DayRevenue[]; planFact: PlanFact;
};
export type PendingDecisions = { total: number; items: TaskItem[] };
