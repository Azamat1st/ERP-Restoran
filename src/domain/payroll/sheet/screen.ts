// Экран «Зарплатная ведомость» (M-77) и плитка «Зарплатный проект» (M-98): одна сборка строк на экран, плитку и выгрузку.
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { payrollSheets, viewLog } from '@/db/schema';
import { matchesSearch } from '@/i18n/search';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { businessToday, isMonth, monthOf } from '../shared';
import { scopeKeyOf } from '../timesheet';
import type { PayrollView } from '../types';
import { loadFullRows } from './load';
import { buildTiles, passesFilter, projectSheetRow, viewOfRow } from './project';
import { SHEET_FILTERS, SHEET_OFFICE, type FullSheetRow, type HomeTile, type SheetGroup, type SheetRow, type SheetScreen, type SheetStatus } from './types';

/** Месяц, который `/a/payroll` открывает по умолчанию: текущий по поясу бизнеса. */
export async function defaultPayrollMonth(now: Date): Promise<string> {
  return monthOf(await businessToday(now));
}

/** Детерминированный uuid «ведомость области за месяц» для журнала просмотров: самой строки ведомости может ещё не быть. */
export function sheetViewId(scopeKey: string, month: string): Id {
  const h = createHash('sha1').update(`payroll_sheet:${scopeKey}:${month}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const screenSchema = z.object({
  month: z.string().refine(isMonth, 'errors.field.invalid'),
  /** Точка; `office` — «Офис»; пусто — все. */
  place: z.string().max(64).optional(),
  filter: z.enum(SHEET_FILTERS).optional(),
  search: z.string().max(100).optional(),
  ip: z.uuid('errors.field.invalid').optional(),
  employment: z.enum(['official', 'unofficial']).optional(),
});
export type ScreenInput = z.input<typeof screenSchema>;

/** Видимые роли строки: управляющий видит только свою точку (чужую просят — FORBIDDEN), бухгалтер по ИП — только свои ИП. */
export async function visibleRows(tx: Tx, ctx: Ctx, month: string, place: string | undefined): Promise<Result<{ rows: FullSheetRow[]; views: Map<Id, PayrollView> }>> {
  const role = ctx.actor.role;
  if (role !== 'admin' && role !== 'chief_accountant' && role !== 'ip_accountant' && role !== 'point_manager') return err('FORBIDDEN');
  let locationId: Id | null | undefined;
  if (role === 'point_manager') {
    if (!ctx.actor.locationId) return err('FORBIDDEN');
    if (place && place !== ctx.actor.locationId) return err('FORBIDDEN');
    locationId = ctx.actor.locationId;
  } else if (place) locationId = place === SHEET_OFFICE ? null : place;
  const all = await loadFullRows(tx, month, { locationId });
  const views = new Map<Id, PayrollView>();
  const rows = all.filter((r) => {
    const v = viewOfRow(ctx.actor, r);
    if (v) views.set(r.employeeId, v);
    return v !== null;
  });
  return ok({ rows, views });
}

/** Экран ведомости: строки по точкам с итогом точки (бывшая «Сводка»), плитки, статусы. Открытие пишется в `view_log` (M-85). */
export async function getPayrollScreen(ctx: Ctx, input: ScreenInput): Promise<Result<SheetScreen>> {
  const parsed = screenSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return withTx(async (tx) => {
    const loaded = await visibleRows(tx, ctx, s.month, s.place);
    if (!loaded.ok) return loaded;
    const { rows: fullRows, views } = loaded.data;
    const view = views.values().next().value ?? (ctx.actor.role === 'ip_accountant' ? 'official' : ctx.actor.role === 'point_manager' ? 'to_pay' : 'full');
    const extra = view === 'full';
    const kept = fullRows.filter((r) => passesFilter(r, view, s.filter) && (!extra || ((!s.ip || r.employerLegalEntityId === s.ip) && (!s.employment || r.employment === s.employment)))
      && (!s.search || matchesSearch(s.search, `${r.fullName} ${r.position}`)));
    const rows = kept.map((r) => projectSheetRow(r, views.get(r.employeeId) as PayrollView));
    const sheets = await tx.select().from(payrollSheets).where(eq(payrollSheets.month, s.month));
    const statusOf = new Map(sheets.map((x) => [x.scopeKey, x]));
    const places = [...new Set(rows.map((r) => r.locationId))];
    const groups: SheetGroup[] = places.map((locationId) => {
      const sheet = statusOf.get(scopeKeyOf(locationId));
      const groupRows = rows.filter((r) => r.locationId === locationId);
      return { locationId, status: (sheet?.status ?? 'draft') as SheetStatus, revision: sheet?.currentRevision ?? 0, rows: groupRows, tiles: buildTiles(groupRows, view) };
    });
    await tx.insert(viewLog).values({ userId: ctx.actor.userId, entity: 'payroll_sheet', entityId: sheetViewId(s.place ?? 'all', s.month), at: ctx.now });
    return ok({ month: s.month, view, groups, tiles: buildTiles(rows, view), rows });
  });
}

/** Плитка «Зарплатный проект» (M-98): те же строки и те же итоги, что «Осталось выдать» на экране по всем точкам. Не `full` — `null`. */
export async function payrollHomeTile(ctx: Ctx, month?: string): Promise<Result<HomeTile | null>> {
  if (ctx.actor.role !== 'admin' && ctx.actor.role !== 'chief_accountant') return ok(null);
  const m = month ?? (await defaultPayrollMonth(ctx.now));
  return withTx(async (tx) => {
    const loaded = await visibleRows(tx, ctx, m, undefined);
    if (!loaded.ok) return loaded;
    const tiles = buildTiles(loaded.data.rows.map((r) => projectSheetRow(r, 'full')), 'full');
    return ok(tiles.view === 'full' ? { month: m, remaining: tiles.remaining, carryOver: tiles.carry } : null);
  });
}
export type { SheetRow };
