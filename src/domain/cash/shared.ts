// Общее для команд смены: точка, обязательные смены дня, остаток кассы точки, статус отчёта дня.
import { and, eq, gte, lte, sql } from 'drizzle-orm';
import { dailyReports, locations, moneyDocs, moneyMovements, shifts } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { fail } from '@/domain/ledger/failure';
import { ensurePlace } from '@/domain/money';
import { localDateIn, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money } from '@/domain/platform/types';
import type { EntryMode, ShiftKind } from './types';

export const POINT_TYPES = ['restaurant', 'market'];

export type Point = { id: Id; name: string; type: string; shiftMode: 'single' | 'day_night'; hasCashRegister: boolean; entryMode: EntryMode };

/** Режим ввода точки — одно правило (решение 5): Маркет без ККТ сдаёт итог дня двумя суммами, остальные — полную смену. */
export const entryModeOf = (point: { type: string; hasCashRegister: boolean }): EntryMode => (point.type === 'market' && !point.hasCashRegister ? 'day_total' : 'full');
/** Режим дня: у дня со сменами — режим его смен (смены до выкатки 0043 — полные, их сдают и правят полным путём), у пустого — режим точки. */
export const dayEntryMode = (point: Pick<Point, 'entryMode'>, dayShifts: { entryMode: EntryMode }[]): EntryMode => dayShifts[0]?.entryMode ?? point.entryMode;
/** Смены дня с учётом режима ввода: у итога дня одна запись, «день + ночь» точки не действует. */
export const effectiveShiftMode = (shiftMode: Point['shiftMode'], entryMode: EntryMode): Point['shiftMode'] => (entryMode === 'day_total' ? 'single' : shiftMode);

/** Права на смену точки: управляющий своей точки и учредитель (в том числе «за точку»). */
export const canWork = (ctx: Ctx, locationId: Id): boolean => can(ctx.actor, 'cash.shift.work', { locationId });
/** Читать отчёт: те, кто ведёт смену точки, и гл. бухгалтер (проверка отчётов). */
export const canRead = (ctx: Ctx, locationId: Id): boolean => canWork(ctx, locationId) || can(ctx.actor, 'cash.report.check');

export async function loadPoint(tx: Tx, locationId: Id): Promise<Point | null> {
  const [row] = await tx.select({ id: locations.id, name: locations.name, type: locations.type, shiftMode: locations.shiftMode,
    hasCashRegister: locations.hasCashRegister, isActive: locations.isActive }).from(locations).where(eq(locations.id, locationId));
  if (!row || !row.isActive || !POINT_TYPES.includes(row.type)) return null;
  const entryMode = entryModeOf(row);
  return { id: row.id, name: row.name, type: row.type, shiftMode: effectiveShiftMode(row.shiftMode as Point['shiftMode'], entryMode), hasCashRegister: row.hasCashRegister, entryMode };
}

/** Смены дня по режиму точки: одна или «день» + «ночь» (ночь относится к дате начала). */
export const requiredKinds = (mode: Point['shiftMode']): ShiftKind[] => (mode === 'day_night' ? ['day', 'night'] : ['single']);

export const businessTodayOf = async (now: Date): Promise<LocalDate> => localDateIn(now, (await getSettings()).timezone);

/** Остаток кассы точки по книге: сумма движений места `point_till`. Что смена приняла, сверяется с ним («сдано прошлой сменой»). */
export async function tillBalance(tx: Tx, locationId: Id, now: Date): Promise<Money> {
  const placeId = await ensurePlace(tx, { kind: 'point_till', locationId }, now);
  const [row] = await tx.select({ sum: sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)` }).from(moneyMovements).where(eq(moneyMovements.placeId, placeId));
  return Number(row.sum);
}

/**
 * Снято менеджером кассы в эту смену (M.3.5: входит в ожидаемый остаток): подтверждённые снятия кассы точки от открытия смены до
 * пересчёта закрытия. Смена, пересчитанная без сети, доходит позже — её пересчёт был не позже времени телефона (`countedOfflineAt`),
 * снятие после него в смену не входит.
 */
export async function pickedUpInShift(tx: Tx, locationId: Id, shift: { openedAt: Date; closingCountedAt: Date | null }, now: Date, countedOfflineAt?: Date | null): Promise<Money> {
  const counted = shift.closingCountedAt ?? now;
  const until = countedOfflineAt && countedOfflineAt < counted ? countedOfflineAt : counted;
  const [row] = await tx.select({ sum: sql<string>`coalesce(sum(${moneyMovements.amountDelta}), 0)` }).from(moneyMovements)
    .innerJoin(moneyDocs, and(eq(moneyMovements.sourceKind, 'doc'), eq(moneyMovements.sourceId, moneyDocs.id), eq(moneyMovements.placeId, moneyDocs.fromPlaceId)))
    .where(and(eq(moneyDocs.type, 'cash_pickup'), eq(moneyDocs.locationId, locationId), gte(moneyMovements.at, shift.openedAt), lte(moneyMovements.at, until)));
  return -Number(row.sum);
}

export async function lockShift(tx: Tx, shiftId: Id) {
  const [row] = await tx.select().from(shifts).where(eq(shifts.id, shiftId)).for('update');
  return row ?? null;
}

/** Отчёт дня сдан, когда сданы все обязательные смены (или помечены нерабочими); иначе — черновик, итог «предварительный». */
export async function refreshReportStatus(tx: Tx, args: { reportId: Id; mode: Point['shiftMode']; now: Date }): Promise<'draft' | 'submitted'> {
  const [report] = await tx.select().from(dailyReports).where(eq(dailyReports.id, args.reportId)).for('update');
  if (!report) fail('NOT_FOUND', 'cash.err.reportNotFound');
  const rows = await tx.select({ kind: shifts.kind, status: shifts.status }).from(shifts).where(eq(shifts.reportId, args.reportId));
  const done = new Set(rows.filter((r) => r.status !== 'open').map((r) => r.kind));
  const complete = requiredKinds(args.mode).every((k) => done.has(k));
  if (report.status === 'draft' && complete) {
    await tx.update(dailyReports).set({ status: 'submitted', submittedAt: args.now }).where(eq(dailyReports.id, args.reportId));
    return 'submitted';
  }
  return report.status === 'draft' ? 'draft' : 'submitted';
}

export const reportKey = (locationId: Id, date: LocalDate) => and(eq(dailyReports.locationId, locationId), eq(dailyReports.businessDate, date));
