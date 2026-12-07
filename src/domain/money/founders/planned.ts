// Плановые платежи и поступления платёжного календаря (M-66): налоги ИП, аренда, разовое — то, чего нет в данных.
// Строка гасится связью со строкой выписки того же ИП и направления; деньги сама не двигает.
import { and, asc, desc, eq, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { bankLineDecisions, bankLines, legalEntities, locations, plannedPayments, type PlannedPaymentDirection, type PlannedPaymentStatus } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { latestDecisionIdSql } from '@/domain/bank/latestDecision';
import { CALENDAR_DAYS } from '@/domain/payables';
import { businessDateOf } from '../docs';

const uuid = z.uuid('errors.field.invalid');
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** `locationId: null` — платёж всей сети (R49). */
export type PlannedPaymentRow = { id: Id; direction: PlannedPaymentDirection; dueDate: string; amount: Money; legalEntityId: Id; legalEntity: string; title: string;
  locationId: Id | null; location: string | null; status: PlannedPaymentStatus; settledBankLineId: Id | null; overdue: boolean };
/** Открытые и погашенные записи с итогами открытых. */
export type PlannedBlock = { open: PlannedPaymentRow[]; settled: PlannedPaymentRow[]; outTotal: Money; inTotal: Money };
/** Без точки — все записи (как до R49), `point` = null. С точкой — её записи и общесетевые: верхний уровень — оба вместе, `point` — только точки
 * (общесетевые на горизонт прогноза показывает `getPointForecast().network`). */
export type PlannedCalendar = PlannedBlock & { today: string; windowEnd: string; location: { id: Id; name: string } | null;
  point: PlannedBlock | null };

const allowed = (ctx: Ctx): boolean => can(ctx.actor, 'debts.pay');

const createSchema = z.object({
  idempotencyKey: uuid, direction: z.enum(['out', 'in']), dueDate: z.string().regex(DATE_RE, 'errors.field.invalid'),
  amount: z.number().int().positive('money.err.amountInvalid').max(Number.MAX_SAFE_INTEGER), legalEntityId: uuid, title: z.string().trim().min(2, 'errors.field.required').max(200),
  /** Точка платежа; пусто — вся сеть. */
  locationId: uuid.nullish(),
});

export async function createPlannedPayment(ctx: Ctx, input: z.input<typeof createSchema>): Promise<Result<{ id: Id }>> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!allowed(ctx)) return err('FORBIDDEN');
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const [prior] = await tx.select({ id: plannedPayments.id, by: plannedPayments.createdBy }).from(plannedPayments).where(eq(plannedPayments.idempotencyKey, a.idempotencyKey));
    if (prior) return prior.by === ctx.actor.userId ? { ok: true as const, data: { id: prior.id }, replayed: true } : err('CONFLICT', 'ledger.idempotencyKeyTaken');
    const [entity] = await tx.select({ id: legalEntities.id }).from(legalEntities).where(and(eq(legalEntities.id, a.legalEntityId), eq(legalEntities.isActive, true)));
    if (!entity) return err('VALIDATION', 'founders.err.entityNotFound');
    if (a.locationId && !(await activeLocation(tx, a.locationId))) return err('VALIDATION', 'founders.err.locationNotFound', { fields: { locationId: 'founders.err.locationNotFound' } });
    const [row] = await tx.insert(plannedPayments).values({ ...a, locationId: a.locationId ?? null, createdBy: ctx.actor.userId, createdAt: ctx.now }).returning({ id: plannedPayments.id });
    return ok({ id: row.id });
  }));
}

/** Действующая точка по id или `null`. */
export async function activeLocation(tx: Tx, id: Id): Promise<{ id: Id; name: string } | null> {
  const [row] = await tx.select({ id: locations.id, name: locations.name }).from(locations).where(and(eq(locations.id, id), eq(locations.isActive, true)));
  return row ?? null;
}

async function lockOpen(tx: Tx, id: Id) {
  const [row] = await tx.select().from(plannedPayments).where(eq(plannedPayments.id, id)).for('update');
  if (!row) fail('NOT_FOUND', 'founders.err.plannedNotFound');
  if (row.status !== 'open') fail('CONFLICT', 'founders.err.plannedClosed');
  return row;
}

const settleSchema = z.object({ id: uuid, bankLineId: uuid, confirmDifference: z.boolean().optional() });

/** Гашение связью со строкой выписки: тот же ИП и направление (выплата — списание, поступление — зачисление); одна строка гасит одну запись.
 * Сумма строки равна плановой; иначе отказ `founders.err.amountDiffers` с цифрами в `meta`, и гасит только явное `confirmDifference`. */
export async function settlePlannedPayment(ctx: Ctx, input: z.input<typeof settleSchema>): Promise<Result<{ id: Id }>> {
  const parsed = settleSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!allowed(ctx)) return err('FORBIDDEN');
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const row = await lockOpen(tx, a.id);
    const [line] = await tx.select({ id: bankLines.id, entity: bankLines.legalEntityId, direction: bankLines.direction, amount: bankLines.amount }).from(bankLines).where(eq(bankLines.id, a.bankLineId));
    if (!line) return err('NOT_FOUND', 'founders.err.lineNotFound');
    if (line.entity !== row.legalEntityId || line.direction !== (row.direction === 'out' ? 'out' : 'in')) return err('VALIDATION', 'founders.err.lineMismatch');
    const [used] = await tx.select({ id: plannedPayments.id }).from(plannedPayments).where(eq(plannedPayments.settledBankLineId, a.bankLineId));
    if (used) return err('CONFLICT', 'founders.err.lineUsed');
    if (line.amount !== row.amount && !a.confirmDifference) return err('VALIDATION', 'founders.err.amountDiffers', { meta: { planned: row.amount, line: line.amount } });
    await tx.update(plannedPayments).set({ status: 'settled', settledBankLineId: a.bankLineId, settledAt: ctx.now, settledBy: ctx.actor.userId }).where(eq(plannedPayments.id, a.id));
    return ok({ id: a.id });
  }));
}

const cancelSchema = z.object({ id: uuid, reason: z.string().trim().min(3, 'money.err.reasonShort').max(500) });

export async function cancelPlannedPayment(ctx: Ctx, input: z.input<typeof cancelSchema>): Promise<Result<{ id: Id }>> {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!allowed(ctx)) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    await lockOpen(tx, parsed.data.id);
    await tx.update(plannedPayments).set({ status: 'cancelled', cancelledAt: ctx.now, cancelledBy: ctx.actor.userId, cancelReason: parsed.data.reason }).where(eq(plannedPayments.id, parsed.data.id));
    return ok({ id: parsed.data.id });
  }));
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Колонки строки записи (с ИП и точкой) — общие для календаря и прогноза точки. */
const plannedRowColumns = {
  id: plannedPayments.id, direction: plannedPayments.direction, dueDate: plannedPayments.dueDate, amount: plannedPayments.amount, legalEntityId: plannedPayments.legalEntityId,
  legalEntity: legalEntities.name, title: plannedPayments.title, locationId: plannedPayments.locationId, location: locations.name, status: plannedPayments.status,
  settledBankLineId: plannedPayments.settledBankLineId,
};

/** Записи (не отменённые) со сроком до `windowEnd` включительно, по сроку и порядку ввода; `overdue` — открытые со сроком раньше `today`. */
export async function plannedRows(tx: Tx, a: { today: string; windowEnd: string; where?: SQL }): Promise<PlannedPaymentRow[]> {
  const rows = await tx.select(plannedRowColumns).from(plannedPayments).innerJoin(legalEntities, eq(legalEntities.id, plannedPayments.legalEntityId))
    .leftJoin(locations, eq(locations.id, plannedPayments.locationId))
    .where(and(lte(plannedPayments.dueDate, a.windowEnd), sql`${plannedPayments.status} <> 'cancelled'`, a.where)).orderBy(asc(plannedPayments.dueDate), asc(plannedPayments.createdAt));
  return rows.map((r) => ({ ...r, overdue: r.status === 'open' && r.dueDate < a.today }));
}

function blockOf(rows: PlannedPaymentRow[], today: string): PlannedBlock {
  const open = rows.filter((r) => r.status === 'open');
  const sum = (direction: PlannedPaymentDirection) => open.filter((r) => r.direction === direction).reduce((s, r) => s + r.amount, 0);
  return { open, settled: rows.filter((r) => r.status === 'settled' && r.dueDate >= today), outTotal: sum('out'), inTotal: sum('in') };
}

const listSchema = z.object({ locationId: uuid.nullish() });

/** Плановые на 14 дней вперёд и просроченные открытые; погашенные за окно — отдельно. Итоги — только открытые (то, что ещё ждёт календарь).
 * С `locationId` (R49) — записи этой точки и всей сети, отдельно блок точки (`point`) со своими итогами; неизвестная точка — NOT_FOUND. */
export async function listPlannedPayments(ctx: Ctx, input: z.input<typeof listSchema> = {}): Promise<Result<PlannedCalendar>> {
  const parsed = listSchema.safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  if (!allowed(ctx)) return err('FORBIDDEN');
  const locationId = parsed.data.locationId ?? null;
  return withTx(async (tx) => {
    const today = await businessDateOf(tx, ctx.now);
    const windowEnd = addDays(today, CALENDAR_DAYS - 1);
    if (!locationId) return ok({ today, windowEnd, location: null, ...blockOf(await plannedRows(tx, { today, windowEnd }), today), point: null });
    const [location] = await tx.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.id, locationId));
    if (!location) return err('NOT_FOUND', 'founders.err.locationNotFound');
    const rows = await plannedRows(tx, { today, windowEnd, where: sql`(${plannedPayments.locationId} = ${locationId} or ${plannedPayments.locationId} is null)` });
    return ok({ today, windowEnd, location, ...blockOf(rows, today), point: blockOf(rows.filter((r) => r.locationId === locationId), today) });
  });
}

const CANDIDATE_LIMIT = 30;
export type SettleCandidate = { id: Id; date: string; amount: Money; counterparty: string | null; purpose: string | null };

/** Строки выписки того же ИП и направления, которыми ещё можно погасить запись (никто их не гасит): подсказка для выбора на экране.
 * Исключённые («Уже учтён в ERP» и прочие) не предлагаются — статус строки по её последнему решению. */
export async function listSettleCandidates(ctx: Ctx, plannedId: Id): Promise<Result<SettleCandidate[]>> {
  if (!allowed(ctx)) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const [row] = await tx.select({ entity: plannedPayments.legalEntityId, direction: plannedPayments.direction }).from(plannedPayments).where(eq(plannedPayments.id, plannedId));
    if (!row) return err('NOT_FOUND', 'founders.err.plannedNotFound');
    const lines = await tx.select({ id: bankLines.id, date: bankLines.date, amount: bankLines.amount, counterparty: bankLines.counterpartyName, purpose: bankLines.purpose })
      .from(bankLines).leftJoin(plannedPayments, eq(plannedPayments.settledBankLineId, bankLines.id))
      .leftJoin(bankLineDecisions, eq(bankLineDecisions.id, latestDecisionIdSql))
      .where(and(eq(bankLines.legalEntityId, row.entity), eq(bankLines.direction, row.direction === 'out' ? 'out' : 'in'), isNull(plannedPayments.id),
        sql`${bankLineDecisions.status} IS DISTINCT FROM 'excluded'`))
      .orderBy(desc(bankLines.date), desc(bankLines.createdAt)).limit(CANDIDATE_LIMIT);
    return ok(lines);
  });
}
