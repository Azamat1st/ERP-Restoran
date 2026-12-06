// Общие правила плана выручки и ФОТ % для экрана учредителей (таск 29) и «Сравнения ресторанов» (M-92): одно место, копий нет.
// План — месячная сумма точки из `revenue_plans`, поровну на дни месяца; плана нет — null, а не ноль.
import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { buildTiles, projectSheetRow, visibleRows } from '@/domain/payroll';
import { withTx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money } from '@/domain/platform/types';

const PERCENT = 100;
const TENTHS = 10;
const MS_DAY = 86_400_000;

export const monthOfDate = (date: LocalDate): string => date.slice(0, 7);
export const daysInMonth = (month: string): number => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

/** План выручки на месяц: «точка:месяц» → сумма. Нет строки — плана нет. */
export async function monthPlans(months: readonly string[]): Promise<Map<string, Money>> {
  if (months.length === 0) return new Map();
  const rows = (await getDb().execute(sql`SELECT location_id, month, amount FROM revenue_plans WHERE month IN (${sql.join(months.map((m) => sql`${m}`), sql`, `)})`)).rows as Record<string, unknown>[];
  return new Map(rows.map((r) => [`${r.location_id}:${r.month}`, Number(r.amount)]));
}

/** План дня точки: месячный план поровну на дни месяца; плана нет — null. */
export function dayPlan(plans: Map<string, Money>, locationId: Id, date: LocalDate): Money | null {
  const month = monthOfDate(date);
  const planned = plans.get(`${locationId}:${month}`);
  return planned === undefined ? null : Math.round(planned / daysInMonth(month));
}

/** Дни периода включительно. */
export function daysOfPeriod(from: LocalDate, to: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += MS_DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Месяцы, которых касается период. */
export const monthsOfPeriod = (from: LocalDate, to: LocalDate): string[] => [...new Set(daysOfPeriod(from, to).map(monthOfDate))];

/** План точки на период: сумма планов дней; ни в одном месяце плана нет — null. */
export function periodPlan(plans: Map<string, Money>, locationId: Id, from: LocalDate, to: LocalDate): Money | null {
  const parts = daysOfPeriod(from, to).map((d) => dayPlan(plans, locationId, d));
  return parts.every((p) => p === null) ? null : parts.reduce<Money>((s, p) => s + (p ?? 0), 0);
}

/** Выручка к плану в процентах (один знак); плана нет или он нулевой — null. */
export const percentOfPlan = (revenue: Money, plan: Money | null): number | null => (plan && plan > 0 ? Math.round((revenue / plan) * PERCENT * TENTHS) / TENTHS : null);

/** ФОТ % = начислено ÷ выручка (один знак); выручки нет — null. */
export const fotPercent = (accrued: Money, revenue: Money): number | null => (revenue > 0 ? Math.round((accrued / revenue) * PERCENT * TENTHS) / TENTHS : null);

/** Начисление ФОТ за месяц: общее по срезу и по точкам. `scope = null` — все строки; иначе — только строки названных точек. */
export async function fotAccrued(ctx: Ctx, month: string, place: Id | undefined, scope: readonly Id[] | null): Promise<{ total: Money; byLocation: Map<Id, Money> }> {
  return withTx(async (tx) => {
    const loaded = await visibleRows(tx, ctx, month, place);
    if (!loaded.ok) return { total: 0, byLocation: new Map<Id, Money>() };
    const accruedOf = (rows: typeof loaded.data.rows): Money => {
      const tiles = buildTiles(rows.map((r) => projectSheetRow(r, 'full')), 'full');
      return tiles.view === 'full' ? tiles.accrued : 0;
    };
    const inScope = loaded.data.rows.filter((r) => scope === null || (r.locationId !== null && scope.includes(r.locationId)));
    const places = [...new Set(inScope.flatMap((r) => (r.locationId === null ? [] : [r.locationId])))];
    return { total: accruedOf(inScope), byLocation: new Map(places.map((id) => [id, accruedOf(inScope.filter((r) => r.locationId === id))])) };
  });
}
