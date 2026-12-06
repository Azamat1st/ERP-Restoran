// «Карта проектов» (U-19, M-91, С5): плитки всех точек с цифрами за вчера. Товарные числа — здесь (U-T4c);
// денежные — поле `money` (выручка вчера, к плану, статус отчёта дня) и `mainCash` («Главная касса»). Только чтение.
// План — общее правило `revenuePlan.ts` (то же, что у экрана учредителей): месячный план поровну на дни месяца; плана нет — `null`.
import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings } from '@/domain/catalog/settings';
import { toLocationSql, seesMoney } from '@/domain/ledger/access';
import { err, ok } from '@/domain/platform';
import type { Ctx, Id, LocalDate, LocationType, Money, Result } from '@/domain/platform/types';
import { getWhereMoney } from '@/domain/money';
import { LIVE_ROW, pnlValueSql, rowDateSql } from './defs/incomeExpenseSql';
import { AWAITING_RECEIPT_STATUSES, AWAITING_RECEIPT_TYPES } from './awaiting';
import { locationFigures } from './dashboardSql';
import { addDays, localDateIn } from './dashboardTypes';
import { summarizePlusesMinuses } from './plusesMinuses';
import { dayPlan, monthOfDate, monthPlans, percentOfPlan } from './revenuePlan';

/** Денежная часть плитки точки (M21): выручка вчера, к плану в процентах, статус отчёта дня. У склада и цеха `null`. */
export type ProjectMoney = { revenue: Money; planPct: number | null; reportStatus: string | null };

export type ProjectTile = {
  locationId: Id;
  name: string;
  type: LocationType;
  isPlaceholderName: boolean;
  goods: {
    /** Приёмок за вчера. */
    receivedCount: number;
    /** Отгрузок за вчера: у склада и цеха — главные числа. */
    shippedCount: number;
    /** Входящих, ждущих приёмки сейчас. */
    awaiting: number;
    overdue: number;
    openAlerts: number;
    /** Деньги товара — только у ресторанов и Маркета и только тому, кто видит цены; у склада и цеха всегда `null`. */
    receivedValue: Money | null;
    shortageValue: Money | null;
    red: boolean;
  };
  money: ProjectMoney | null;
};

export type ProjectsMap = { date: LocalDate; tiles: ProjectTile[]; mainCash: Money };

const TYPE_ORDER = ['restaurant', 'market', 'warehouse', 'cex'] as const;
const list = (values: readonly string[]): SQL => sql.join(values.map((v) => sql`${v}`), sql`, `);

type CountRow = { id: string; name: string; type: LocationType; placeholder: boolean; received_count: number; shipped_count: number; awaiting: number };

async function countsByLocation(day: LocalDate, tz: string): Promise<CountRow[]> {
  const p = { from: day, to: day };
  const res = await getDb().execute<CountRow>(sql`SELECT l.id::text AS id, l.name, l.type, l.is_placeholder_name AS placeholder,
      (SELECT count(*)::int FROM documents r WHERE r.type = 'receipt' AND r.status <> 'cancelled' AND r.location_id = l.id
        AND ${inLocalDaysSql(sql`r.created_at`, p, tz)}) AS received_count,
      (SELECT count(*)::int FROM documents t WHERE t.type = 'transfer' AND t.status <> 'cancelled' AND coalesce(t.from_location_id, t.location_id) = l.id
        AND ${inLocalDaysSql(sql`t.created_at`, p, tz)}) AS shipped_count,
      (SELECT count(*)::int FROM documents a WHERE a.type IN (${list(AWAITING_RECEIPT_TYPES)}) AND a.status IN (${list(AWAITING_RECEIPT_STATUSES)})
        AND ${toLocationSql('a')} = l.id) AS awaiting
    FROM locations l WHERE l.is_active ORDER BY l.name`);
  return res.rows;
}

type MoneyRow = { id: string; revenue: string; report_status: string | null };

/** Выручка вчера по точкам (правило ОПиУ `pnlValueSql`, без обращённых строк), к плану и статус отчёта дня. */
async function moneyByLocation(day: LocalDate, tz: string): Promise<Map<string, ProjectMoney>> {
  const res = await getDb().execute<MoneyRow>(sql`SELECT l.id::text AS id, r.status AS report_status,
      coalesce((SELECT sum(${pnlValueSql('revenue')}) FROM money_movements m WHERE m.location_id = l.id AND ${LIVE_ROW} AND ${rowDateSql(tz)} = ${day}::date), 0)::text AS revenue
    FROM locations l LEFT JOIN daily_reports r ON r.location_id = l.id AND r.business_date = ${day}::date
    WHERE l.is_active AND l.type IN ('restaurant', 'market')`);
  const plans = await monthPlans([monthOfDate(day)]);
  return new Map(res.rows.map((r) => [r.id, { revenue: Number(r.revenue), planPct: percentOfPlan(Number(r.revenue), dayPlan(plans, r.id, day)), reportStatus: r.report_status }]));
}

/** Плитки точек по порядку «рестораны → Маркет → склад → цех», внутри вида — по названию. Только учредитель. */
export async function getProjectsMap(ctx: Ctx): Promise<Result<ProjectsMap>> {
  if (ctx.actor.role !== 'admin') return err('FORBIDDEN', 'errors.forbidden');
  const { timezone } = await getSettings();
  const date = addDays(localDateIn(ctx.now, timezone), -1);
  const slice = { from: date, to: date, tz: timezone, locationId: null, productId: null, now: ctx.now };
  const [counts, figures, pm, moneyOf] = await Promise.all([countsByLocation(date, timezone), locationFigures(slice),
    summarizePlusesMinuses(ctx, { from: date, to: date }), moneyByLocation(date, timezone)]);
  const where = await getWhereMoney(ctx);
  const figureOf = new Map(figures.map((f) => [f.locationId, f]));
  const pmOf = new Map(pm.byLocation.map((l) => [l.locationId, l]));
  const priced = seesMoney(ctx.actor);
  const tiles = counts.map((c): ProjectTile => {
    const f = figureOf.get(c.id);
    const p = pmOf.get(c.id);
    const stock = c.type === 'warehouse' || c.type === 'cex';
    const overdue = f?.overdue ?? 0;
    return {
      locationId: c.id, name: c.name, type: c.type, isPlaceholderName: c.placeholder,
      goods: {
        receivedCount: c.received_count, shippedCount: c.shipped_count, awaiting: c.awaiting, overdue, openAlerts: f?.openAlerts ?? 0,
        receivedValue: priced && !stock ? (f?.receivedValue ?? 0) : null, shortageValue: priced && !stock ? (p?.minus ?? 0) : null,
        red: (p?.minusOutOfTolerance ?? 0) > 0 || overdue > 0,
      },
      money: moneyOf.get(c.id) ?? null,
    };
  });
  const rank = (type: LocationType) => TYPE_ORDER.indexOf(type as (typeof TYPE_ORDER)[number]);
  const mainCash = where.ok ? (where.data.groups.find((g) => g.kind === 'main_cash')?.total ?? 0) : 0;
  return ok({ date, mainCash, tiles: [...tiles].sort((a, b) => rank(a.type) - rank(b.type) || a.name.localeCompare(b.name, 'ru')) });
}
