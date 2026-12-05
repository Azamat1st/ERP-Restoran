// Панель админов (§12 «Панель», история 86): плитки, «Ждут вашего решения», «Точки за период», «Товары за период», график.
// Минус и плюс берутся из «Плюсов и минусов» (summarizePlusesMinuses) — одно правило для отчёта и панели.
import { localDaysInterval } from '@/domain/platform/businessDay';
import { z } from 'zod';
import { getAlert } from '@/domain/alerts';
import type { AlertView } from '@/domain/alerts/types';
import { getSettings } from '@/domain/catalog/settings';
import { err, ok, validationError } from '@/domain/platform';
import type { BaseUnit, Ctx, Result } from '@/domain/platform/types';
import { locationFigures, pendingAlertIds, productFigures, receivedByDay, type Slice, tileCounts } from './dashboardSql';
import { countJournalRows } from './defs/journal';
import {
  addDays, DASHBOARD_DAYS, DASHBOARD_TOP_PRODUCTS, type Dashboard, type DashboardFilters, type DashboardLocationRow,
  type DashboardProductRow, localDateIn,
} from './dashboardTypes';
import { type PlusesMinusesSummary, summarizePlusesMinuses } from './plusesMinuses';

/** Сколько карточек «Ждут вашего решения» показывать сразу; остальные — на /a/alerts. */
export const PENDING_LIMIT = 20;

const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)));
const schema = z.object({
  from: localDate.optional(), to: localDate.optional(), locationId: z.uuid().nullish(), productId: z.uuid().nullish(),
}).refine((f) => (f.from === undefined) === (f.to === undefined) && (!f.from || !f.to || f.from <= f.to), { path: ['to'], message: 'errors.field.invalid' });

export async function getAdminDashboard(ctx: Ctx, input: DashboardFilters): Promise<Result<Dashboard>> {
  if (ctx.actor.role !== 'admin') return err('FORBIDDEN', 'errors.forbidden'); // права раньше входа: сотрудник не узнаёт, что вход неверен
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { timezone } = await getSettings();
  const yesterday = addDays(localDateIn(ctx.now, timezone), -1);
  const f = parsed.data;
  const s: Slice = { from: f.from ?? yesterday, to: f.to ?? yesterday, tz: timezone, locationId: f.locationId ?? null,
    productId: f.productId ?? null, now: ctx.now };
  const chart: Slice = { ...s, from: addDays(s.to, -(DASHBOARD_DAYS - 1)) };
  const pm = (x: Slice) => summarizePlusesMinuses(ctx, { from: x.from, to: x.to, locationId: x.locationId, productId: x.productId });

  const [tiles, byAdmin, pmPeriod, pmChart, locations, receivedDays, pendingIds] = await Promise.all([
    tileCounts(s), countJournalRows(ctx, byAdminJournalFilters(s)), pm(s), pm(chart), locationFigures(s), receivedByDay(chart),
    pendingAlertIds(s, PENDING_LIMIT)]);
  const top = pmPeriod.byProduct.slice(0, DASHBOARD_TOP_PRODUCTS);
  const [products, pending] = await Promise.all([productFigures(s, top.map((p) => p.productId)), loadAlerts(ctx, pendingIds)]);

  const minusByDay = new Map(pmChart.byDay.map((d) => [d.date, d.minus]));
  return ok({
    period: { from: s.from, to: s.to },
    // «Списано ₽» — из «Плюсов и минусов» (цена оценки, §9): своей оценки списаний панель не считает.
    tiles: { ...tiles, byAdmin, shortageValue: pmPeriod.total.minus, surplusValue: pmPeriod.total.plus, writtenOffValue: pmPeriod.total.writtenOff },
    pending,
    byLocation: locationRows(locations, pmPeriod),
    byProduct: top.map((p): DashboardProductRow => {
      const fig = products.get(p.productId);
      return { productId: p.productId, name: p.productName, unit: (p.unit as BaseUnit | undefined) ?? null, receivedQty: fig?.receivedQty ?? 0,
        receivedValue: fig?.receivedValue ?? 0, shortageQty: p.minusQty ?? null, shortageValue: p.minus, surplusValue: p.plus ?? null,
        priceGrowthMaxPct: fig?.priceGrowthMaxPct ?? null, lastPrice: fig?.lastPrice ?? null };
    }),
    daily: Array.from({ length: DASHBOARD_DAYS }, (_, i) => {
      const date = addDays(chart.from, i);
      return { date, receivedValue: receivedDays.get(date) ?? 0, shortageValue: minusByDay.get(date) ?? 0 };
    }),
  });
}

/**
 * Фильтры журнала, на который ведёт плитка «выполнил админ» (ui/dashboard/links journalPeriodHref пишет те же): с 00:00 первого дня
 * по 23:59 последнего в поясе бизнеса, точка и товар панели, метка byAdmin. Плитка — число строк этого журнала.
 */
const byAdminJournalFilters = (s: Slice) => ({ interval: localDaysInterval(s), location: s.locationId,
  product: s.productId, flag: 'byAdmin' });

/** Строки точек, где за период что-то было; красная — минус вне допуска или просрочка приёмки. */
function locationRows(figures: Awaited<ReturnType<typeof locationFigures>>, pm: PlusesMinusesSummary): DashboardLocationRow[] {
  const pmBy = new Map(pm.byLocation.map((l) => [l.locationId, l]));
  return figures.flatMap((l) => {
    const p = pmBy.get(l.locationId);
    const row: DashboardLocationRow = { ...l, writtenOffValue: p?.writtenOff ?? 0, shortageValue: p?.minus ?? 0, surplusValue: p?.plus ?? 0,
      red: (p?.minusOutOfTolerance ?? 0) > 0 || l.overdue > 0 };
    const empty = [row.receivedValue, row.shippedValue, row.shortageValue, row.surplusValue, row.writtenOffValue, row.overdue, row.openAlerts]
      .every((v) => v === 0);
    return empty ? [] : [row];
  });
}

async function loadAlerts(ctx: Ctx, ids: string[]): Promise<AlertView[]> {
  const views = await Promise.all(ids.map((alertId) => getAlert(ctx, { alertId })));
  return views.flatMap((v) => (v.ok ? [v.data] : []));
}
