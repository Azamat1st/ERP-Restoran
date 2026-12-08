// Недостача кассы смены (M-18, M-19): до порога — комментарий и сразу в расходы; выше — решение гл. бухгалтера или учредителя
// («Списать» — расход «Недостача кассы», «Удержать» — долг сотрудника со ссылкой на смену). До решения в расходы не входит.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { cashShortages, dailyReports, employees, shifts } from '@/db/schema';
import { autoClose } from '@/domain/alerts';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { postMoneyMovements, recordApproval, systemArticleId } from '@/domain/money';
import { addEmployeeDebtInternal } from '@/domain/payroll';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money, Result, SysCtx } from '@/domain/platform/types';

/**
 * Расход «Недостача кассы»: место не нужно (деньги ушли из кассы раньше, `shortage_pending`), признаётся один раз под id недостачи.
 * День отчёта уже закрыт — только с разрешением учредителя на этот день (`closedEditId`), его проверяет запись движений.
 */
export async function postShortageWriteOff(tx: Tx, sys: SysCtx, args: { shortageId: Id; amount: Money; locationId: Id; businessDate: LocalDate; closedEditId?: Id | null }): Promise<void> {
  const articleId = await systemArticleId(tx, 'cash_shortage');
  if (!articleId) fail('NOT_FOUND', 'cash.err.shortageArticle');
  await postMoneyMovements(tx, sys, { source: { kind: 'shift', id: args.shortageId }, revision: 1, allowOverdraft: true, closedEditId: args.closedEditId ?? undefined, lines: [{
    placeId: null, amountDelta: -args.amount, flow: 'shortage_write_off', articleId, locationId: args.locationId, businessDate: args.businessDate }] });
}

export type ShortageDecision = 'write_off' | 'deduct';

/** Внутренняя: решение по недостаче в транзакции вызывающего (команда и кнопки тревоги `cash_discrepancy`). Права проверяет вызывающий. */
export async function decideShortageInternal(tx: Tx, ctx: Ctx, args: { shiftId: Id; decision: ShortageDecision; employeeId?: Id | null; comment?: string | null;
  closedEditId?: Id | null }): Promise<void> {
  const [row] = await tx.select({ shortage: cashShortages, shift: shifts, report: dailyReports }).from(cashShortages)
    .innerJoin(shifts, eq(shifts.id, cashShortages.shiftId)).innerJoin(dailyReports, eq(dailyReports.id, shifts.reportId))
    .where(eq(cashShortages.shiftId, args.shiftId)).for('update', { of: cashShortages });
  if (!row) fail('NOT_FOUND', 'cash.err.noShortage');
  if (row.shortage.status !== 'pending') fail('CONFLICT', 'cash.err.shortageDecided');
  let employeeId: Id | null = args.employeeId ?? null;
  if (args.decision === 'deduct') {
    if (!employeeId) {
      const [byUser] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.userId, row.shift.openedBy));
      employeeId = byUser?.id ?? null;
    }
    if (!employeeId) fail('VALIDATION', 'errors.validation', { fields: { employeeId: 'cash.err.deductEmployee' } });
  }
  // шаг утверждения: «один шаг гл. бухгалтера или учредителя»; автор смены своего решения не принимает
  await recordApproval(tx, ctx, { subject: 'cash_shortage', subjectId: row.shortage.id, step: 'check', decision: 'approved', comment: args.comment ?? args.decision,
    locationId: row.report.locationId });
  if (args.decision === 'write_off') {
    await postShortageWriteOff(tx, ctx, { shortageId: row.shortage.id, amount: row.shortage.amount, locationId: row.report.locationId, businessDate: row.report.businessDate,
      closedEditId: args.closedEditId });
  } else {
    await addEmployeeDebtInternal(tx, ctx, { employeeId: employeeId as Id, kind: 'shortage', amount: row.shortage.amount, source: { shiftId: row.shift.id }, comment: args.comment ?? null });
  }
  await tx.update(cashShortages).set({ status: args.decision, employeeId, decidedBy: ctx.actor.userId, decidedAt: ctx.now, comment: args.comment ?? null })
    .where(eq(cashShortages.id, row.shortage.id));
  await autoClose(tx, { dedupeKey: `cash_discrepancy:${row.shift.id}`, reasonKey: 'cash.alert.decided', at: ctx.now });
}

const decideSchema = z.object({ shiftId: z.uuid('errors.field.invalid'), decision: z.enum(['write_off', 'deduct']), employeeId: z.uuid('errors.field.invalid').nullish(),
  comment: z.string().trim().max(500).nullish(),
  /** Разрешение учредителя на закрытый день отчёта (`requestReportEdit` → `decideClosedEdit`): без него «Списать» после закрытия недели — CONFLICT. */
  closedEditId: z.uuid('errors.field.invalid').nullish() });

/** Решение по недостаче выше порога: гл. бухгалтер или учредитель, один шаг. Повтор после решения — CONFLICT. */
export async function decideShortage(ctx: Ctx, input: z.input<typeof decideSchema>): Promise<Result<{ status: ShortageDecision }>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'approval.check')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    await decideShortageInternal(tx, ctx, parsed.data);
    return ok({ status: parsed.data.decision });
  }));
}
