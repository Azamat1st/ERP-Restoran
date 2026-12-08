// Общие помощники модуля payroll: нормализация телефона, хэши, месяцы, назначения и ставки на дату.
import { createHmac } from 'node:crypto';
import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import { employeeAssignments, employeeRates } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { config, localDateIn, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, SysCtx } from '@/domain/platform/types';
import type { RateInfo } from './types';

const PHONE_MIN_DIGITS = 9;
const UZ_LOCAL_DIGITS = 9;
const RU_FULL_DIGITS = 11;

/** Только цифры; 9 цифр — узбекский номер без кода страны, 8… из 11 цифр — российский. Слишком короткий — null. */
export function normalizePhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/\D/g, '');
  if (digits.length < PHONE_MIN_DIGITS) return null;
  if (digits.length === UZ_LOCAL_DIGITS) return `998${digits}`;
  if (digits.length === RU_FULL_DIGITS && digits.startsWith('8')) return `7${digits.slice(1)}`;
  return digits;
}

/** Хэш номера карты или паспорта: пробелы и регистр не важны. Само значение не хранится.
 * HMAC с ключом `PAYROLL_HASH_KEY`: утечка одной базы не даёт перебрать паспорт или карту. */
export function hashSecret(raw: string | null | undefined): string | null {
  const clean = (raw ?? '').replace(/[\s-]/g, '').toLowerCase();
  return clean ? createHmac('sha256', config.payrollHashKey).update(clean).digest('hex') : null;
}

const RU_CITIZEN = /^(рф|россия|российская|ru|rf|russia)/i;
/** Иностранец: гражданство указано и не российское. Работает только официально (M-99). */
export const isForeignCitizenship = (c: string | null | undefined): boolean => Boolean(c && c.trim() && !RU_CITIZEN.test(c.trim()));

export const monthOf = (date: LocalDate): string => date.slice(0, 7);
export const monthStart = (month: string): LocalDate => `${month}-01`;
export function monthEnd(month: string): LocalDate {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}
export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
export const isMonth = (v: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/**
 * Ключ долга «переплата», который пишет «Удержать» у тревоги «аванс выше порога»: один на сотрудника и месяц. Превышение уходит в этот долг,
 * поэтому ведомость того же месяца вычитает аванс без него (`loadFullRows`) — иначе превышение удержалось бы дважды.
 */
export const advanceOverLimitDebtKey = (employeeId: Id, month: string): string => `advance_over_limit:${employeeId}:${month}`;

/** Сегодня по поясу бизнеса. */
export async function businessToday(now: Date): Promise<LocalDate> {
  return localDateIn(now, (await getSettings()).timezone);
}

type AssignmentRow = typeof employeeAssignments.$inferSelect;
/** Действующее на месяц назначение: последнее не отменённое с from_month ≤ месяца. null — назначений нет. */
export function assignmentAt(rows: readonly AssignmentRow[], month: string): { id: Id; locationId: Id | null; fromMonth: string } | null {
  const cancelled = new Set(rows.map((r) => r.cancelsId).filter(Boolean));
  const live = rows.filter((r) => !r.cancelsId && !cancelled.has(r.id) && r.fromMonth <= month);
  live.sort((a, b) => (a.fromMonth === b.fromMonth ? a.createdAt.getTime() - b.createdAt.getTime() : a.fromMonth < b.fromMonth ? -1 : 1));
  const last = live.at(-1);
  return last ? { id: last.id, locationId: last.locationId, fromMonth: last.fromMonth } : null;
}

export async function assignmentsOf(tx: Tx, employeeIds: readonly Id[]): Promise<Map<Id, AssignmentRow[]>> {
  const map = new Map<Id, AssignmentRow[]>();
  if (employeeIds.length === 0) return map;
  const rows = await tx.select().from(employeeAssignments).where(inArray(employeeAssignments.employeeId, [...employeeIds]));
  for (const r of rows) map.set(r.employeeId, [...(map.get(r.employeeId) ?? []), r]);
  return map;
}

export async function locationOfEmployee(tx: Tx, employeeId: Id, month: string): Promise<Id | null> {
  const rows = (await assignmentsOf(tx, [employeeId])).get(employeeId) ?? [];
  return assignmentAt(rows, month)?.locationId ?? null;
}

const toRate = (r: typeof employeeRates.$inferSelect): RateInfo => ({ id: r.id, kind: r.kind, amount: r.amount, percent: r.percent,
  percentBase: r.percentBase, normDays: r.normDays, effectiveFrom: r.effectiveFrom });

/** Ставка, действующая на дату: последняя «действует с» не позже даты; при равенстве — позже записанная. */
export async function rateAt(tx: Tx, employeeId: Id, date: LocalDate): Promise<RateInfo | null> {
  const [row] = await tx.select().from(employeeRates)
    .where(and(eq(employeeRates.employeeId, employeeId), lte(employeeRates.effectiveFrom, date)))
    .orderBy(desc(employeeRates.effectiveFrom), desc(employeeRates.createdAt)).limit(1);
  return row ? toRate(row) : null;
}

export async function allRates(tx: Tx, employeeId: Id): Promise<RateInfo[]> {
  const rows = await tx.select().from(employeeRates).where(eq(employeeRates.employeeId, employeeId))
    .orderBy(desc(employeeRates.effectiveFrom), desc(employeeRates.createdAt));
  return rows.map(toRate);
}

export const actorIdOf = (ctx: Ctx | SysCtx): Id | null => ('actor' in ctx ? ctx.actor.userId : null);
