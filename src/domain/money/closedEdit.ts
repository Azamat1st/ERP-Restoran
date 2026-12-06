// Правка закрытого периода — отдельный путь (M.3.4, M-21, M-65): просьба → разрешение учредителя (один шаг) → одна запись источника.
// Идентификатор просьбы = ключ идемпотентности; разрешение хранится строкой `approvals` (`closed_period_edit`).
import { and, eq, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { approvals, moneyMovements } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { approvalState, recordApproval, requireApproval } from './approvals';
import { closeClosedPeriodEditAlert, raiseClosedPeriodEdit } from './founders/closedEditAlert';
import { checkClosedEditPermit, type ClosedEditData } from './closedEditPermit';
import { findClosedPeriod } from './periods';
import { MONEY_PERIOD_KINDS, type ApprovalState, type MoneyPeriodKind, type MoneySource } from './types';

const requestSchema = z.object({
  // месяц товара просят по документу (`movement.requestStockEdit`), а не этой командой
  idempotencyKey: z.uuid('errors.field.invalid'), kind: z.enum(MONEY_PERIOD_KINDS).refine((k) => k !== 'stock_month', 'errors.field.invalid'), scopeKey: z.string().min(1).max(100),
  periodKey: z.string().min(1).max(40), reason: z.string().trim().min(3, 'money.err.reasonShort').max(500),
});
export type ClosedEditRequest = z.input<typeof requestSchema>;
export type ClosedEditResult = { requestId: Id; state: ApprovalState };

/** Просьба внутри транзакции: период, причина и (у месяца товара) документ и его точка. */
export type ClosedEditRequestArgs = { idempotencyKey: Id; kind: MoneyPeriodKind; scopeKey: string; periodKey: string; reason: string;
  documentId?: Id | null; locationId?: Id | null };

/**
 * Просьба править закрытый период: гл. бухгалтер и управляющий (своей точки) просят, учредитель разрешает или правит сам
 * (его просьба разрешена сразу). Период должен быть закрыт.
 */
export async function requestClosedEdit(ctx: Ctx, input: ClosedEditRequest): Promise<Result<ClosedEditResult>> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  const locationId = s.kind === 'day' ? s.scopeKey : undefined;
  if (!can(ctx.actor, 'cash.report.request_edit', { locationId })) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const { replayed, ...data } = await requestClosedEditInternal(tx, ctx, s);
    return replayed ? { ok: true as const, data, replayed: true } : ok(data);
  }));
}

/**
 * Просьба без проверки прав (их проверяет вызывающая команда — `requestClosedEdit` или `movement.requestStockEdit`).
 * Период не закрыт → NOT_FOUND `money.err.periodNotClosed`; повтор ключа — прежняя просьба (`replayed`).
 */
export async function requestClosedEditInternal(tx: Tx, ctx: Ctx, s: ClosedEditRequestArgs): Promise<ClosedEditResult & { replayed: boolean }> {
  const periodId = await findClosedPeriod(tx, s.kind, s.scopeKey, s.periodKey);
  if (!periodId) fail('NOT_FOUND', 'money.err.periodNotClosed');
  const data: ClosedEditData = { kind: s.kind, scopeKey: s.scopeKey, periodKey: s.periodKey, periodId, reason: s.reason,
    ...(s.documentId ? { documentId: s.documentId, locationId: s.locationId ?? null } : {}) };
  const before = (await approvalState(tx, 'closed_period_edit', [s.idempotencyKey])).get(s.idempotencyKey);
  const state = await requireApproval(tx, ctx, { subject: 'closed_period_edit', subjectId: s.idempotencyKey, amount: 0, founderMin: 0, steps: ['approve'], data });
  if (before) return { requestId: s.idempotencyKey, state, replayed: true };
  const selfApproved = ctx.actor.role === 'admin';
  // учредитель правит сам: разрешение его же просьбы — единственное исключение «автор не решает своё»
  if (selfApproved) {
    await tx.insert(approvals).values({ subject: 'closed_period_edit', subjectId: s.idempotencyKey, kind: 'step', step: 'approve', decision: 'approved',
      actorUserId: ctx.actor.userId, comment: 'founder', at: ctx.now });
  }
  // тревога `closed_period_edit` (M-65) — единственная точка подключения; владелец — founders/closedEditAlert
  await raiseClosedPeriodEdit(tx, ctx, { requestId: s.idempotencyKey, kind: s.kind, scopeKey: s.scopeKey, periodKey: s.periodKey, reason: s.reason, selfApproved,
    documentId: s.documentId ?? null, locationId: s.locationId ?? null });
  const finalState = selfApproved ? (await approvalState(tx, 'closed_period_edit', [s.idempotencyKey])).get(s.idempotencyKey) as ApprovalState : state;
  return { requestId: s.idempotencyKey, state: finalState, replayed: false };
}

const decideSchema = z.object({ requestId: z.uuid('errors.field.invalid'), decision: z.enum(['approved', 'rejected']), comment: z.string().trim().max(500).nullish() });

/** Решение учредителя по чужой просьбе (`cash.report.closed_edit`). Разрешение действует на одного источника записей. */
export async function decideClosedEdit(ctx: Ctx, input: z.input<typeof decideSchema>): Promise<Result<ClosedEditResult>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'cash.report.closed_edit')) return err('FORBIDDEN');
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => ok(await decideClosedEditInternal(tx, ctx, s))));
}

/** Решение внутри транзакции (его зовёт и кнопка тревоги `closed_period_edit`): шаг утверждения и закрытие тревоги по просьбе. */
export async function decideClosedEditInternal(tx: Tx, ctx: Ctx, s: { requestId: Id; decision: 'approved' | 'rejected'; comment?: string | null }): Promise<ClosedEditResult> {
  const state = await recordApproval(tx, ctx, { subject: 'closed_period_edit', subjectId: s.requestId, step: 'approve', decision: s.decision, comment: s.comment });
  const [request] = await tx.select({ data: approvals.data }).from(approvals)
    .where(and(eq(approvals.subject, 'closed_period_edit'), eq(approvals.subjectId, s.requestId), eq(approvals.kind, 'request')));
  const kind = (request?.data as ClosedEditData | null)?.kind;
  if (kind) await closeClosedPeriodEditAlert(tx, ctx, { requestId: s.requestId, kind, decision: s.decision });
  return { requestId: s.requestId, state };
}

/** Разрешение годится для строки закрытого дня: утверждено, на этот день (вид `day`) и ещё не потрачено другим источником. */
export async function assertClosedEditPermit(tx: Tx, requestId: Id, period: { scopeKey: string; periodKey: string }, source: MoneySource): Promise<void> {
  // вид обязателен: иначе разрешение другого вида с совпавшими ключами (точка, дата) годилось бы для дня
  await checkClosedEditPermit(tx, requestId, { kind: 'day', ...period });
  // «одно разрешение — один источник» и при параллельных вызовах: проверка идёт под замком на id просьбы
  await tx.execute(sql`select pg_advisory_xact_lock(7005, hashtext(${requestId}))`);
  const [other] = await tx.select({ one: sql`1` }).from(moneyMovements).where(and(eq(moneyMovements.closedEditId, requestId),
    or(ne(moneyMovements.sourceKind, source.kind), ne(moneyMovements.sourceId, source.id))));
  if (other) fail('CONFLICT', 'money.err.closedEditUsed');
}
