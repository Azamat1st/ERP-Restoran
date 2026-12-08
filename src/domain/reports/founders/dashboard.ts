// Экран учредителей (M-88 – M-90): чёрная «Выручка» и плитки ФОТ % · Наличные · Деньги на счетах · Долги, график за 30 дней с планом,
// точки за вчера, план-факт. Только чтение; каждое число считается правилом владельца (кассы, денег, зарплаты, долгов).
import { getSettings } from '@/domain/catalog/settings';
import { can } from '@/domain/identity/permissions';
import { getWhereMoney } from '@/domain/money';
import { getSupplierDebts } from '@/domain/payables';
import { err, ok } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money, Result } from '@/domain/platform/types';
import { addDays, DASHBOARD_DAYS, localDateIn } from '../dashboardTypes';
import { dayPlan, fotAccrued, fotPercent, monthOfDate } from '../revenuePlan';
import { countMyTasks, listMyTasks } from '../tasks';
import { lastStatementDate, locationsOfEntity, monthPlans, reportStatuses, revenueRows, salesPoints, type RevenueRow } from './queries';
import type { AccountsTile, CashTile, DayRevenue, DebtsTile, FotTile, FoundersDashboard, FoundersFilters, PendingDecisions, PlanFact, PointRevenue, RevenueBlock } from './types';

const WEEK_DAYS = 7;
const PERCENT = 100;
const sum = (rows: readonly { revenue: Money }[]) => rows.reduce((s, r) => s + r.revenue, 0);
const pctChange = (value: Money, base: Money | null): number | null => (base && base > 0 ? Math.round(((value - base) / base) * PERCENT * 10) / 10 : null);

const planSum = (parts: (Money | null)[]): Money | null => (parts.every((p) => p === null) ? null : parts.reduce<Money>((s, p) => s + (p ?? 0), 0));

/** Точки, которые попадают в срез: фильтр по точке и по ИП (пересечение); null — все. */
async function scopeIds(f: FoundersFilters): Promise<Id[] | null> {
  const byEntity = f.legalEntityId ? await locationsOfEntity(f.legalEntityId) : null;
  if (f.locationId && byEntity) return byEntity.includes(f.locationId) ? [f.locationId] : [];
  if (f.locationId) return [f.locationId];
  return byEntity;
}

async function fotTile(ctx: Ctx, month: string, date: LocalDate, place: Id | undefined, target: number, scope: readonly Id[] | null): Promise<FotTile> {
  // Тем же правилом, что выручка: в срез ИП и точки попадают только строки его точек.
  const { total: accrued } = await fotAccrued(ctx, month, place, scope);
  const revenue = sum(await revenueRows({ from: `${month}-01`, to: date, locationIds: scope }));
  const pct = fotPercent(accrued, revenue);
  return { month, accrued, revenue, pct, red: pct !== null && pct > target };
}

async function moneyTiles(ctx: Ctx, today: LocalDate, limit: number, staleDays: number): Promise<{ cash: CashTile; accounts: AccountsTile } | null> {
  const where = await getWhereMoney(ctx);
  if (!where.ok) return null;
  const total = (kind: string) => where.data.groups.find((g) => g.kind === kind)?.total ?? 0;
  const managers = where.data.groups.find((g) => g.kind === 'manager_cash')?.places ?? [];
  const last = await lastStatementDate();
  const stale = last !== null && addDays(last, staleDays) < today;
  return {
    cash: { total: total('point_till') + total('manager_cash') + total('main_cash'), managerHeld: total('manager_cash'), red: managers.some((m) => m.balance > limit) },
    accounts: { total: total('bank_account'), lastStatement: last, red: stale },
  };
}

async function debtsTile(ctx: Ctx): Promise<DebtsTile> {
  const debts = await getSupplierDebts(ctx);
  const totals = debts.ok ? debts.data.totals : { debt: 0, overdue: 0, credit: 0 };
  // «САЛОМ нам» не подключён (М-88), поэтому красным плитку делает только своя просрочка поставщикам.
  return { supplier: totals.debt, overdue: totals.overdue, red: totals.overdue > 0, prepaid: totals.credit };
}

function planFactOf(month: string, points: { id: Id; name: string }[], plans: Map<string, Money>, rows: RevenueRow[]): PlanFact {
  const list = points.map((p) => ({ locationId: p.id, name: p.name, plan: plans.get(`${p.id}:${month}`) ?? null,
    fact: sum(rows.filter((r) => r.locationId === p.id)) }));
  return { month, rows: list, plan: planSum(list.map((r) => r.plan)), fact: list.reduce((s, r) => s + r.fact, 0) };
}

/** Видят учредитель и гл. бухгалтер (как «Выплаты учредителям»); остальные — FORBIDDEN, чужие деньги не отдаются. */
export async function getFoundersDashboard(ctx: Ctx, filters: FoundersFilters = {}): Promise<Result<FoundersDashboard>> {
  if (!can(ctx.actor, 'founder.payout.create')) return err('FORBIDDEN');
  const settings = await getSettings();
  const t = settings.thresholds;
  const today = localDateIn(ctx.now, settings.timezone);
  const date = filters.date ?? addDays(today, -1);
  const month = monthOfDate(date);
  const scope = await scopeIds(filters);
  const firstDay = addDays(date, -(DASHBOARD_DAYS - 1));
  const monthStart = `${month}-01`;
  const [points, windowRows, plans, statuses, tilesMoney, debts, fot] = await Promise.all([
    salesPoints(scope), revenueRows({ from: firstDay < monthStart ? firstDay : monthStart, to: date, locationIds: scope }),
    monthPlans([...new Set([firstDay, date, monthStart].map(monthOfDate))]), reportStatuses(date),
    moneyTiles(ctx, today, t.managerCashLimit, t.statementStaleDays), debtsTile(ctx),
    fotTile(ctx, month, date, filters.locationId ?? undefined, t.fotTargetPct, scope)]);
  if (!tilesMoney) return err('FORBIDDEN');

  const dayRows = windowRows.filter((r) => r.date === date);
  const lastWeekDate = addDays(date, -WEEK_DAYS);
  const lastWeek = sum(windowRows.filter((r) => r.date === lastWeekDate));
  const planToday = planSum(points.map((p) => dayPlan(plans, p.id, date)));
  const total = sum(dayRows);
  const revenue: RevenueBlock = { date, total, plan: planToday, lastWeek, vsPlanPct: pctChange(total, planToday), vsWeekPct: pctChange(total, lastWeek),
    red: planToday !== null && planToday > 0 && total < planToday * (1 - t.revenueBelowPlanPct / PERCENT) };
  const daily: DayRevenue[] = Array.from({ length: DASHBOARD_DAYS }, (_, i) => {
    const d = addDays(firstDay, i);
    return { date: d, revenue: sum(windowRows.filter((r) => r.date === d)), plan: planSum(points.map((p) => dayPlan(plans, p.id, d))) };
  });
  const pointRows: PointRevenue[] = points.map((p) => ({ locationId: p.id, name: p.name, revenue: sum(dayRows.filter((r) => r.locationId === p.id)),
    plan: dayPlan(plans, p.id, date), reportStatus: statuses.get(p.id) ?? null }));
  return ok({ date, revenue, points: pointRows, daily, planFact: planFactOf(month, points, plans, windowRows.filter((r) => r.date >= monthStart)),
    tiles: { fot, cash: tilesMoney.cash, accounts: tilesMoney.accounts, debts } });
}

/** «Ждут решения»: всё из источников группы `decide` для этого человека; число = строкам = Σ счётчиков источников. */
export async function getPendingDecisions(ctx: Ctx): Promise<Result<PendingDecisions>> {
  if (!can(ctx.actor, 'founder.payout.create')) return err('FORBIDDEN');
  const [total, list] = await Promise.all([countMyTasks(ctx, { group: 'decide' }), listMyTasks(ctx, { group: 'decide' })]);
  if (!list.ok) return list;
  return ok({ total, items: list.data.items });
}
