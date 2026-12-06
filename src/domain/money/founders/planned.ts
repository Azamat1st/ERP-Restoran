// Плановые платежи и поступления платёжного календаря (M-66): налоги ИП, аренда, разовое — то, чего нет в данных.
// Строка гасится связью со строкой выписки того же ИП и направления; деньги сама не двигает.
import { and, asc, desc, eq, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { bankLines, legalEntities, plannedPayments, type PlannedPaymentDirection, type PlannedPaymentStatus } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { CALENDAR_DAYS } from '@/domain/payables';
import { businessDateOf } from '../docs';

const uuid = z.uuid('errors.field.invalid');
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export type PlannedPaymentRow = { id: Id; direction: PlannedPaymentDirection; dueDate: string; amount: Money; legalEntityId: Id; legalEntity: string; title: string;
  status: PlannedPaymentStatus; settledBankLineId: Id | null; overdue: boolean };
export type PlannedCalendar = { today: string; windowEnd: string; open: PlannedPaymentRow[]; settled: PlannedPaymentRow[]; outTotal: Money; inTotal: Money };

const allowed = (ctx: Ctx): boolean => can(ctx.actor, 'debts.pay');

const createSchema = z.object({
  idempotencyKey: uuid, direction: z.enum(['out', 'in']), dueDate: z.string().regex(DATE_RE, 'errors.field.invalid'),
  amount: z.number().int().positive('money.err.amountInvalid').max(Number.MAX_SAFE_INTEGER), legalEntityId: uuid, title: z.string().trim().min(2, 'errors.field.required').max(200),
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
    const [row] = await tx.insert(plannedPayments).values({ ...a, createdBy: ctx.actor.userId, createdAt: ctx.now }).returning({ id: plannedPayments.id });
    return ok({ id: row.id });
  }));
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

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Плановые на 14 дней вперёд и просроченные открытые; погашенные за окно — отдельно. Итоги — только открытые (то, что ещё ждёт календарь). */
export async function listPlannedPayments(ctx: Ctx): Promise<Result<PlannedCalendar>> {
  if (!allowed(ctx)) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const today = await businessDateOf(tx, ctx.now);
    const windowEnd = addDays(today, CALENDAR_DAYS - 1);
    const rows = await tx.select({ id: plannedPayments.id, direction: plannedPayments.direction, dueDate: plannedPayments.dueDate, amount: plannedPayments.amount,
      legalEntityId: plannedPayments.legalEntityId, legalEntity: legalEntities.name, title: plannedPayments.title, status: plannedPayments.status, settledBankLineId: plannedPayments.settledBankLineId })
      .from(plannedPayments).innerJoin(legalEntities, eq(legalEntities.id, plannedPayments.legalEntityId))
      .where(and(lte(plannedPayments.dueDate, windowEnd), sql`${plannedPayments.status} <> 'cancelled'`)).orderBy(asc(plannedPayments.dueDate), asc(plannedPayments.createdAt));
    const view = rows.map((r) => ({ ...r, overdue: r.status === 'open' && r.dueDate < today }));
    const open = view.filter((r) => r.status === 'open');
    const sum = (direction: PlannedPaymentDirection) => open.filter((r) => r.direction === direction).reduce((s, r) => s + r.amount, 0);
    return ok({ today, windowEnd, open, settled: view.filter((r) => r.status === 'settled' && r.dueDate >= today), outTotal: sum('out'), inTotal: sum('in') });
  });
}

const CANDIDATE_LIMIT = 30;
export type SettleCandidate = { id: Id; date: string; amount: Money; counterparty: string | null; purpose: string | null };

/** Строки выписки того же ИП и направления, которыми ещё можно погасить запись (никто их не гасит): подсказка для выбора на экране. */
export async function listSettleCandidates(ctx: Ctx, plannedId: Id): Promise<Result<SettleCandidate[]>> {
  if (!allowed(ctx)) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const [row] = await tx.select({ entity: plannedPayments.legalEntityId, direction: plannedPayments.direction }).from(plannedPayments).where(eq(plannedPayments.id, plannedId));
    if (!row) return err('NOT_FOUND', 'founders.err.plannedNotFound');
    const lines = await tx.select({ id: bankLines.id, date: bankLines.date, amount: bankLines.amount, counterparty: bankLines.counterpartyName, purpose: bankLines.purpose })
      .from(bankLines).leftJoin(plannedPayments, eq(plannedPayments.settledBankLineId, bankLines.id))
      .where(and(eq(bankLines.legalEntityId, row.entity), eq(bankLines.direction, row.direction === 'out' ? 'out' : 'in'), isNull(plannedPayments.id)))
      .orderBy(desc(bankLines.date), desc(bankLines.createdAt)).limit(CANDIDATE_LIMIT);
    return ok(lines);
  });
}
