// Утверждения (M.3.4, «двухшаговые, как в ТЗ»). Состояние считается по строкам `approvals` при чтении.
// Правило: ниже порога один шаг гл. бухгалтера, выше — гл. бухгалтер → учредитель; предложение гл. бухгалтера уже проверено им;
// автор не делает шагов своего утверждения; без активного гл. бухгалтера учредитель проходит оба шага (с отметкой «роль пустует»),
// а единственный активный учредитель — даже если он автор. Иначе — тупик `NO_OWN_STEP` (M-2).
import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { approvals, moneyDocs, users } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { fail } from '@/domain/ledger/failure';

import type { Tx } from '@/domain/platform';
import type { Ctx, Id, Money } from '@/domain/platform/types';
import type { ApprovalDecision, ApprovalState, ApprovalStep, ApprovalSubject } from './types';

const APPROVAL_LOCK_NAMESPACE = 7004;
const BOTH_FOUNDERS: readonly ApprovalStep[] = ['approve', 'second_approve'];

/** Шаги по сумме и порогу: выплата учредителю — один учредитель или оба; остальное — проверка, выше порога ещё утверждение. */
export function planFor(subject: ApprovalSubject, amount: Money, founderMin: Money): readonly ApprovalStep[] {
  const aboveThreshold = amount >= founderMin;
  if (subject === 'founder_payout') return aboveThreshold ? BOTH_FOUNDERS : ['approve'];
  return aboveThreshold ? ['check', 'approve'] : ['check'];
}

type RequestArgs = { subject: ApprovalSubject; subjectId: Id; amount: Money; founderMin: Money; steps?: readonly ApprovalStep[]; data?: object };

async function loadRows(tx: Tx, subject: ApprovalSubject, ids: Id[]) {
  if (ids.length === 0) return [];
  return tx.select().from(approvals).where(and(eq(approvals.subject, subject), inArray(approvals.subjectId, ids))).orderBy(approvals.id);
}

/** Состояние утверждений по id предметов; предмет без предложения в карту не попадает. */
export async function approvalState(tx: Tx, subject: ApprovalSubject, ids: Id[]): Promise<Map<Id, ApprovalState>> {
  const rows = await loadRows(tx, subject, ids);
  const states = new Map<Id, ApprovalState>();
  for (const row of rows) {
    if (row.kind === 'request') {
      states.set(row.subjectId, { plan: (row.plan ?? []) as ApprovalStep[], done: [], rejected: false, complete: false, next: null, authorUserId: row.actorUserId, roleVacant: false });
      continue;
    }
    const state = states.get(row.subjectId);
    if (!state || !row.step) continue;
    if (row.decision === 'rejected') states.set(row.subjectId, { ...state, rejected: true });
    else states.set(row.subjectId, { ...state, done: [...state.done, row.step], roleVacant: state.roleVacant || row.roleVacant });
  }
  return new Map([...states].map(([id, s]) => {
    const remaining = s.plan.filter((step) => !s.done.includes(step));
    const complete = !s.rejected && remaining.length === 0;
    return [id, { ...s, complete, next: s.rejected || complete ? null : remaining[0] }];
  }));
}

async function activeCount(tx: Tx, role: 'chief_accountant' | 'admin'): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(users).where(and(eq(users.role, role), eq(users.isActive, true)));
  return row.n;
}

/**
 * Правило «пустующая роль / единственный учредитель» — одно на все двухшаговые утверждения (деньги, заявки сотрудников).
 * `chiefVacant`: действует учредитель, а активного гл. бухгалтера нет — он проходит оба шага (с отметкой «роль пустует»).
 * `soleFounder`: при этом он единственный активный учредитель — проходит шаги даже своего предложения.
 */
export async function approvalVacancy(tx: Tx, actor: Pick<Ctx['actor'], 'role'>): Promise<{ chiefVacant: boolean; soleFounder: boolean }> {
  const chiefVacant = actor.role === 'admin' && (await activeCount(tx, 'chief_accountant')) === 0;
  const soleFounder = chiefVacant && (await activeCount(tx, 'admin')) === 1;
  return { chiefVacant, soleFounder };
}

/** Предложение на утверждение: пишет план шагов; предложение гл. бухгалтера считается проверенным. Повтор — прежнее состояние. */
export async function requireApproval(tx: Tx, ctx: Ctx, args: RequestArgs): Promise<ApprovalState> {
  const existing = (await approvalState(tx, args.subject, [args.subjectId])).get(args.subjectId);
  if (existing) {
    if (existing.authorUserId !== ctx.actor.userId) fail('CONFLICT', 'money.err.approvalKeyTaken');
    return existing;
  }
  const plan = args.steps ?? planFor(args.subject, args.amount, args.founderMin);
  await tx.insert(approvals).values({ subject: args.subject, subjectId: args.subjectId, kind: 'request', plan: [...plan],
    actorUserId: ctx.actor.userId, data: args.data ?? null, at: ctx.now });
  if (ctx.actor.role === 'chief_accountant' && plan[0] === 'check') {
    await tx.insert(approvals).values({ subject: args.subject, subjectId: args.subjectId, kind: 'step', step: 'check', decision: 'approved',
      actorUserId: ctx.actor.userId, comment: 'author', at: ctx.now });
  }
  return (await approvalState(tx, args.subject, [args.subjectId])).get(args.subjectId) as ApprovalState;
}

export type RecordApprovalArgs = { subject: ApprovalSubject; subjectId: Id; step: ApprovalStep; decision: ApprovalDecision; comment?: string | null;
  /** Получатель выплаты учредителю: он не подтверждает её сам (`founder.payout.confirm`). */
  payeeUserId?: Id | null; locationId?: Id | null; legalEntityId?: Id | null };

/**
 * Шаг утверждения. Права — `can()` (`approval.check` / `approval.final`); после отказа и после завершения шаги не принимаются.
 * Один человек не делает два шага, кроме учредителя при пустующей роли гл. бухгалтера. Тупик — FORBIDDEN `money.err.noOwnStep`.
 */
/** Получатель выплаты: из данных предложения, затем из документа-предмета; аргумент вызывающего — лишь запасной (его можно «забыть»). */
async function payeeOf(tx: Tx, args: RecordApprovalArgs): Promise<Id | null> {
  const [request] = await tx.select({ data: approvals.data }).from(approvals)
    .where(and(eq(approvals.subject, args.subject), eq(approvals.subjectId, args.subjectId), eq(approvals.kind, 'request')));
  const stored = (request?.data as { payeeUserId?: Id | null } | null)?.payeeUserId;
  if (stored) return stored;
  const [doc] = await tx.select({ payee: moneyDocs.counterpartyUserId }).from(moneyDocs).where(eq(moneyDocs.id, args.subjectId));
  return doc?.payee ?? args.payeeUserId ?? null;
}

export async function recordApproval(tx: Tx, ctx: Ctx, args: RecordApprovalArgs): Promise<ApprovalState> {
  // шаги одного предложения идут по очереди: гонка двух шагов видит чужой результат и отвечает CONFLICT, а не падает на уникальном индексе
  await tx.execute(sql`select pg_advisory_xact_lock(${APPROVAL_LOCK_NAMESPACE}, hashtext(${`${args.subject}:${args.subjectId}`}))`);
  const payeeUserId = await payeeOf(tx, args);
  const state = (await approvalState(tx, args.subject, [args.subjectId])).get(args.subjectId);
  if (!state) fail('NOT_FOUND', 'money.err.approvalNotFound');
  if (state.rejected || state.complete) fail('CONFLICT', 'money.err.approvalClosed');
  if (state.next !== args.step) fail('CONFLICT', 'money.err.approvalStepOrder', { next: state.next });
  const perm = args.step === 'check' ? 'approval.check' : 'approval.final';
  const scope = { authorUserId: state.authorUserId, locationId: args.locationId ?? undefined, legalEntityId: args.legalEntityId ?? undefined };
  // выплата учредителю — «выше порога оба учредителя»: пустующая роль гл. бухгалтера ей не помогает, вторую подпись ставит другой человек
  const vacancy = await approvalVacancy(tx, ctx.actor);
  const isFounderPayout = args.subject === 'founder_payout';
  const chiefVacant = vacancy.chiefVacant && !isFounderPayout;
  const onlyFounder = vacancy.soleFounder && !isFounderPayout;
  const permitted = can(ctx.actor, perm, scope)
    && (args.step !== 'approve' || !payeeUserId || can(ctx.actor, 'founder.payout.confirm', { payeeUserId }));
  // получатель не открывает подтверждение своей выплаты (`approve`), но при двух подписях закрывает её вторым (`second_approve`): «оба» учредителя
  const [stepsByActor] = await tx.select({ n: count() }).from(approvals)
    .where(and(eq(approvals.subject, args.subject), eq(approvals.subjectId, args.subjectId), eq(approvals.kind, 'step'), eq(approvals.actorUserId, ctx.actor.userId)));
  const repeatsOwnStep = stepsByActor.n > 0 && ctx.actor.userId !== state.authorUserId;
  // единственный активный учредитель за пустующую роль проходит шаги даже своего утверждения; сам получатель своих шагов не проходит
  const soleFounder = onlyFounder && payeeUserId !== ctx.actor.userId;
  const allowed = soleFounder || (permitted && (!repeatsOwnStep || chiefVacant));
  if (!allowed) fail('FORBIDDEN', 'money.err.noOwnStep');
  const roleVacant = chiefVacant && (args.step === 'check' || soleFounder || repeatsOwnStep);
  try {
    await tx.insert(approvals).values({ subject: args.subject, subjectId: args.subjectId, kind: 'step', step: args.step, decision: args.decision,
      actorUserId: ctx.actor.userId, comment: args.comment ?? null, roleVacant, at: ctx.now });
  } catch (e) {
    if ((e as { cause?: { code?: string } }).cause?.code === '23505') fail('CONFLICT', 'money.err.approvalStepOrder', { next: null });
    throw e;
  }
  return (await approvalState(tx, args.subject, [args.subjectId])).get(args.subjectId) as ApprovalState;
}
