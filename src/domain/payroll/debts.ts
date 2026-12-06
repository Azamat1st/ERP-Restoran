// Долги сотрудников (M-76): записи только на вставку, долг = сумма. Внутренняя `addEmployeeDebtInternal` — для кассы, приёмки,
// инвентаризации (таски 08, 09): повтор той же причины ничего не добавляет. Зачёт и экраны долгов — таск 19.
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { employeeDebtEntries, employees } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result, SysCtx } from '@/domain/platform/types';
import { actorIdOf } from './shared';
import { DEBT_KINDS, DEBT_REDUCING_KINDS, type DebtKind } from './types';

const MAX_KOPECKS = Number.MAX_SAFE_INTEGER;

export type DebtSource = { shiftId?: Id; discrepancyId?: Id; sheetId?: Id };
export type AddDebtArgs = { employeeId?: Id; userId?: Id; kind: DebtKind; amount: number; source?: DebtSource; comment?: string | null; idempotencyKey?: string;
  /** Расчётный месяц зачёта (`YYYY-MM`): запись действует на долг на начало месяца после него. Для `offset`, сделанного ведомостью. */
  effectiveMonth?: string;
  /** Номер круга зачёта по ведомости: повторная выплата после отмены пишет новую запись, а не упирается в прежнюю. */
  round?: number;
  /** Обратная запись гасящего вида (отмена выплаты): долг растёт на `amount`, проверка «не больше долга» не нужна. */
  reversal?: boolean };

function sourceKey(source: DebtSource | undefined): string | null {
  if (!source) return null;
  if (source.shiftId) return `shift:${source.shiftId}`;
  if (source.discrepancyId) return `discrepancy:${source.discrepancyId}`;
  if (source.sheetId) return `sheet:${source.sheetId}`;
  return null;
}

/**
 * Внутренняя: пишет строку долга в транзакции вызывающего, права не проверяет. Сотрудник — по `employeeId` или по учётке (`userId`);
 * нет карточки — NOT_FOUND. `amount` > 0 в копейках; гасящие виды (`offset`, `write_off`) уменьшают долг сами.
 * С источником (смена, расхождение, ведомость) запись одна на причину: повтор возвращает `created: false`. Без источника обязателен
 * `idempotencyKey` (повтор по нему тоже `created: false`). Гашение больше текущего долга — VALIDATION `payroll.err.exceedsDebt`.
 */
export async function addEmployeeDebtInternal(tx: Tx, ctx: Ctx | SysCtx, args: AddDebtArgs): Promise<{ entryId: number | null; created: boolean; employeeId: Id }> {
  if (!Number.isSafeInteger(args.amount) || args.amount <= 0 || args.amount > MAX_KOPECKS) fail('VALIDATION', 'payroll.err.amount');
  if (!DEBT_KINDS.includes(args.kind)) fail('VALIDATION', 'payroll.err.debtKind');
  let employeeId = args.employeeId;
  if (!employeeId) {
    if (!args.userId) fail('VALIDATION', 'payroll.err.employeeRequired');
    const [row] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.userId, args.userId));
    if (!row) fail('NOT_FOUND', 'payroll.err.noEmployeeForUser');
    employeeId = row.id;
  }
  // строка сотрудника блокируется: два гашения подряд не проверяют долг по одному и тому же остатку
  if ((await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, employeeId)).for('update')).length === 0) fail('NOT_FOUND', 'payroll.err.employeeNotFound');
  const key = sourceKey(args.source);
  const dedupeKey = key ? `${args.reversal ? 'reversal:' : ''}${args.kind}:${key}:${employeeId}${args.round === undefined ? '' : `:r${args.round}`}` : null;
  if (dedupeKey) {
    const [dup] = await tx.select({ id: employeeDebtEntries.id }).from(employeeDebtEntries).where(eq(employeeDebtEntries.dedupeKey, dedupeKey));
    if (dup) return { entryId: dup.id, created: false, employeeId };
  } else {
    // без источника повтор неотличим от новой записи: нужен ключ, и по нему повтор возвращает прежнюю строку
    if (!args.idempotencyKey) fail('VALIDATION', 'payroll.err.keyRequired');
    const [same] = await tx.select({ id: employeeDebtEntries.id, employeeId: employeeDebtEntries.employeeId }).from(employeeDebtEntries)
      .where(eq(employeeDebtEntries.idempotencyKey, args.idempotencyKey));
    if (same) {
      if (same.employeeId !== employeeId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { entryId: same.id, created: false, employeeId };
    }
  }
  const isReducing = DEBT_REDUCING_KINDS.includes(args.kind) && !args.reversal;
  if (isReducing && args.amount > (await employeeDebtBalance(tx, employeeId))) fail('VALIDATION', 'payroll.err.exceedsDebt');
  const delta = isReducing ? -args.amount : args.amount;
  const [row] = await tx.insert(employeeDebtEntries).values({ employeeId, kind: args.kind, amountDelta: delta, shiftId: args.source?.shiftId ?? null,
    discrepancyId: args.source?.discrepancyId ?? null, sheetId: args.source?.sheetId ?? null, comment: args.comment ?? null,
    dedupeKey, idempotencyKey: args.idempotencyKey ?? null, effectiveMonth: args.effectiveMonth ?? null, authorUserId: actorIdOf(ctx), createdAt: ctx.now })
    .onConflictDoNothing({ target: employeeDebtEntries.dedupeKey }).returning({ id: employeeDebtEntries.id });
  return { entryId: row?.id ?? null, created: Boolean(row), employeeId };
}

/** Долг сотрудника сейчас, копейки; не бывает отрицательным: гашение не превышает долг (`payroll.err.exceedsDebt`). */
export async function employeeDebtBalance(tx: Tx, employeeId: Id): Promise<number> {
  const [row] = await tx.select({ total: sql<string>`coalesce(sum(${employeeDebtEntries.amountDelta}), 0)` }).from(employeeDebtEntries)
    .where(eq(employeeDebtEntries.employeeId, employeeId));
  return Number(row?.total ?? 0);
}

const manualSchema = z.object({
  idempotencyKey: z.uuid('errors.field.invalid'), employeeId: z.uuid('errors.field.invalid'), kind: z.enum(DEBT_KINDS),
  amount: z.number().int('errors.field.invalid').positive('errors.field.invalid').max(MAX_KOPECKS),
  comment: z.string().trim().min(1, 'errors.field.required').max(500),
});

/** Ручной долг (недостача, бой посуды, займ, переплата, питание / форма): гл. бухгалтер и учредитель. */
export async function addEmployeeDebt(ctx: Ctx, input: z.input<typeof manualSchema>): Promise<Result<{ entryId: number; balance: number }>> {
  const parsed = manualSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'payroll.debt.manual')) return err('FORBIDDEN');
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const [replay] = await tx.select().from(employeeDebtEntries).where(eq(employeeDebtEntries.idempotencyKey, s.idempotencyKey));
    if (replay) {
      if (replay.authorUserId !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { ok: true as const, data: { entryId: replay.id, balance: await employeeDebtBalance(tx, replay.employeeId) }, replayed: true };
    }
    const added = await addEmployeeDebtInternal(tx, ctx, { employeeId: s.employeeId, kind: s.kind, amount: s.amount, comment: s.comment, idempotencyKey: s.idempotencyKey });
    return ok({ entryId: added.entryId as number, balance: await employeeDebtBalance(tx, s.employeeId) });
  }));
}

/** Долг сотрудника для карточки: сумма на сейчас. Видит тот, кто вносит долги (гл. бухгалтер, учредитель). */
export async function getEmployeeDebtBalance(ctx: Ctx, input: { employeeId: Id }): Promise<Result<{ balance: number }>> {
  const parsed = z.object({ employeeId: z.uuid('errors.field.invalid') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'payroll.debt.manual')) return err('FORBIDDEN');
  return withTx(async (tx) => ok({ balance: await employeeDebtBalance(tx, parsed.data.employeeId) }));
}
