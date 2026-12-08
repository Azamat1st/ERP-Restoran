// Загрузка исходных данных ведомости и сборка полных строк (до проекции по роли). Читает таблицы владельцев SQL-ом.
import { and, eq, gte, inArray, isNull, lt, lte, notInArray, or, sql } from 'drizzle-orm';
import {
  employeeDebtEntries, employeeRates, employees, moneyMovements, moneyPlaces, payrollAdjustments, payrollPayouts, timesheetEntries,
} from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { revenueSql } from '@/domain/cash/sql';
import type { Tx } from '@/domain/platform';
import { dayStartSql } from '@/domain/platform/businessDaySql';
import type { Id } from '@/domain/platform/types';
import { advanceOverLimitDebtKey, assignmentAt, assignmentsOf, monthEnd, monthStart } from '../shared';
import { DEBT_REDUCING_KINDS, type RateInfo } from '../types';
import { cardPlannedByEmployee } from '../official/plan';
import { calcPayrollLine, type RateSegment } from './calc';
import type { AdjustmentLine, FullSheetRow } from './types';

export type RowScope = { locationId?: Id | null };

const sumByEmployee = (rows: { employeeId: Id; total: string }[]): Map<Id, number> => new Map(rows.map((r) => [r.employeeId, Number(r.total)]));

async function revenueOf(tx: Tx, locationId: Id, month: string): Promise<number> {
  const res = await tx.execute(sql`select coalesce(sum(rev.revenue), 0)::bigint as total from ${revenueSql('rev')}
    where rev.location_id = ${locationId} and rev.business_date >= ${monthStart(month)}::date and rev.business_date <= ${monthEnd(month)}::date`);
  return Number((res.rows[0] as { total: string }).total);
}

function rateOn(rates: readonly (RateInfo & { createdAt: Date })[], date: string): (RateInfo & { createdAt: Date }) | null {
  let found: (RateInfo & { createdAt: Date }) | null = null;
  for (const r of rates) if (r.effectiveFrom <= date && (!found || r.effectiveFrom >= found.effectiveFrom)) found = r;
  return found;
}

/** Полные строки месяца: сотрудники, назначенные на месяц (`locationId` undefined — все; null — «Офис»). Всё в копейках. */
export async function loadFullRows(tx: Tx, month: string, scope: RowScope = {}): Promise<FullSheetRow[]> {
  const settings = await getSettings();
  const people = await tx.select().from(employees).where(inArray(employees.status, ['active', 'dismissed']));
  const assigned = await assignmentsOf(tx, people.map((p) => p.id));
  const placed = people.map((p) => ({ p, at: assignmentAt(assigned.get(p.id) ?? [], month) })).filter((x) => x.at !== null)
    .filter((x) => scope.locationId === undefined || (x.at?.locationId ?? null) === scope.locationId);
  if (placed.length === 0) return [];
  const ids = placed.map((x) => x.p.id);
  const start = monthStart(month); const end = monthEnd(month);
  const [rateRows, sheetRows, advRows, payRows, adjRows, debtStartRows, newDebtRows, heldAdvanceRows] = await Promise.all([
    tx.select().from(employeeRates).where(inArray(employeeRates.employeeId, ids)),
    tx.select().from(timesheetEntries).where(and(inArray(timesheetEntries.employeeId, ids), gte(timesheetEntries.workDate, start), lte(timesheetEntries.workDate, end))).orderBy(timesheetEntries.id),
    tx.select({ employeeId: moneyMovements.employeeId, kind: moneyPlaces.kind, total: sql<string>`sum(-${moneyMovements.amountDelta})` }).from(moneyMovements)
      .innerJoin(moneyPlaces, eq(moneyPlaces.id, moneyMovements.placeId))
      .where(and(eq(moneyMovements.flow, 'salary_advance'), eq(moneyMovements.payrollMonth, month), inArray(moneyMovements.employeeId, ids)))
      .groupBy(moneyMovements.employeeId, moneyPlaces.kind),
    tx.select().from(payrollPayouts).where(and(eq(payrollPayouts.month, month), eq(payrollPayouts.status, 'active'), inArray(payrollPayouts.employeeId, ids))),
    tx.select().from(payrollAdjustments).where(and(eq(payrollAdjustments.month, month), eq(payrollAdjustments.status, 'active'), inArray(payrollAdjustments.employeeId, ids))).orderBy(payrollAdjustments.createdAt),
    tx.select({ employeeId: employeeDebtEntries.employeeId, total: sql<string>`sum(${employeeDebtEntries.amountDelta})` }).from(employeeDebtEntries)
      .where(and(inArray(employeeDebtEntries.employeeId, ids), or(and(isNull(employeeDebtEntries.effectiveMonth), sql`${employeeDebtEntries.createdAt} < ${dayStartSql(start, settings.timezone)}`),
        lt(employeeDebtEntries.effectiveMonth, month)))).groupBy(employeeDebtEntries.employeeId),
    tx.select({ employeeId: employeeDebtEntries.employeeId, total: sql<string>`sum(${employeeDebtEntries.amountDelta})` }).from(employeeDebtEntries)
      // обратная запись зачёта (отмена выплаты) — тоже плюс, но это не новый долг: гасящие виды сюда не входят
      .where(and(inArray(employeeDebtEntries.employeeId, ids), sql`${employeeDebtEntries.amountDelta} > 0`, notInArray(employeeDebtEntries.kind, [...DEBT_REDUCING_KINDS]),
        sql`${employeeDebtEntries.createdAt} >= ${dayStartSql(start, settings.timezone)}`, sql`${employeeDebtEntries.createdAt} < ${dayStartSql(monthEnd(month), settings.timezone)} + interval '1 day'`))
      .groupBy(employeeDebtEntries.employeeId),
    // превышение аванса, которое «Удержать» уже перенесло в долг «переплата»: из аванса месяца оно не вычитается второй раз
    tx.select({ employeeId: employeeDebtEntries.employeeId, total: sql<string>`sum(${employeeDebtEntries.amountDelta})` }).from(employeeDebtEntries)
      .where(inArray(employeeDebtEntries.idempotencyKey, ids.map((id) => advanceOverLimitDebtKey(id, month)))).groupBy(employeeDebtEntries.employeeId),
  ]);
  const cardPlan = await cardPlannedByEmployee(tx, month, ids);
  const ratesBy = new Map<Id, (RateInfo & { createdAt: Date })[]>();
  for (const r of rateRows) {
    const info = { id: r.id, kind: r.kind, amount: r.amount, percent: r.percent, percentBase: r.percentBase, normDays: r.normDays, effectiveFrom: r.effectiveFrom, createdAt: r.createdAt };
    ratesBy.set(r.employeeId, [...(ratesBy.get(r.employeeId) ?? []), info]);
  }
  const lastEntry = new Map<string, (typeof sheetRows)[number]>();
  for (const e of sheetRows) lastEntry.set(`${e.employeeId}|${e.workDate}`, e);
  const debtStart = sumByEmployee(debtStartRows); const newDebts = sumByEmployee(newDebtRows); const heldAdvance = sumByEmployee(heldAdvanceRows);
  const revenue = new Map<Id, number>();
  const rows: FullSheetRow[] = [];
  for (const { p, at } of placed) {
    const rates = ratesBy.get(p.id) ?? [];
    const segs = new Map<Id, RateSegment & { base: RateInfo }>();
    for (const [key, e] of lastEntry) {
      if (!key.startsWith(`${p.id}|`)) continue;
      const rate = rateOn(rates, e.workDate);
      if (!rate) continue;
      const seg = segs.get(rate.id) ?? { kind: rate.kind, amount: rate.amount, percent: rate.percent, normDays: rate.normDays ?? settings.thresholds.defaultNormDays,
        days: 0, shifts: 0, hours: 0, pieces: 0, revenue: 0, base: rate };
      segs.set(rate.id, { ...seg, days: seg.days + (e.shifts > 0 || e.hours > 0 ? 1 : 0), shifts: seg.shifts + e.shifts, hours: seg.hours + e.hours, pieces: seg.pieces + e.pieces });
    }
    let incomplete = false;
    const segments: RateSegment[] = [];
    for (const seg of segs.values()) {
      if (seg.kind !== 'percent') { segments.push(seg); continue; }
      if (seg.base.percentBase !== 'location_revenue' || !at?.locationId) { incomplete = true; segments.push(seg); continue; }
      if (!revenue.has(at.locationId)) revenue.set(at.locationId, await revenueOf(tx, at.locationId, month));
      segments.push({ ...seg, revenue: revenue.get(at.locationId) ?? 0 });
    }
    const adjustments: AdjustmentLine[] = adjRows.filter((a) => a.employeeId === p.id).map((a) => ({ id: a.id, kind: a.kind, amount: a.amount, reason: a.reason }));
    const advances = advRows.filter((a) => a.employeeId === p.id);
    const advancesCard = advances.filter((a) => a.kind === 'bank_account').reduce((s, a) => s + Number(a.total), 0);
    const advancesAll = advances.reduce((s, a) => s + Number(a.total), 0) - (heldAdvance.get(p.id) ?? 0);
    const pays = payRows.filter((x) => x.employeeId === p.id);
    const cashPaid = pays.filter((x) => x.channel === 'cash').reduce((s, x) => s + x.amount, 0);
    const cardPaid = pays.filter((x) => x.channel === 'card').reduce((s, x) => s + x.amount, 0);
    const cardPlanned = cardPlan.get(p.id) ?? 0; // «на карту» из действующего файла 1С (официальная часть, M-79)
    const line = calcPayrollLine({ segments, adjustments, advances: advancesAll, paid: cashPaid + cardPaid, debtStart: debtStart.get(p.id) ?? 0,
      newDebts: newDebts.get(p.id) ?? 0, isOfficial: p.employment === 'official', officialOffsetMaxPct: settings.thresholds.officialOffsetMaxPct, cardPlanned });
    const current = rateOn(rates, end);
    const totals = [...segs.values()].reduce((t, s) => ({ days: t.days + s.days, shifts: t.shifts + s.shifts, hours: t.hours + s.hours, pieces: t.pieces + s.pieces }), { days: 0, shifts: 0, hours: 0, pieces: 0 });
    rows.push({ ...line, employeeId: p.id, fullName: p.fullName, position: p.position, locationId: at?.locationId ?? null, employment: p.employment,
      employerLegalEntityId: p.employerLegalEntityId, rateLabel: current ? { kind: current.kind, amount: current.amount, percent: current.percent } : null,
      isMixedRate: new Set([...segs.values()].map((s) => s.kind)).size > 1, workedDays: totals.days, normDays: current?.normDays ?? settings.thresholds.defaultNormDays,
      shifts: totals.shifts, hours: totals.hours, pieces: totals.pieces, adjustments, advancesCard, cardPlanned, cardPaid, cashPaid, incomplete });
  }
  // уволенный без начислений и авансов в месяце в ведомость не попадает
  return rows.filter((r) => !(r.employment && people.find((p) => p.id === r.employeeId)?.status === 'dismissed' && r.accrued === 0 && r.advances === 0))
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru'));
}
