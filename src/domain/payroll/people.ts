// Люди зарплатного проекта (M-69, M-72): карточка и заявки на приём, ставки «действует с», переводы с 1-го числа, связь с учёткой
// и работником с PIN. Команда сама открывает withTx; создающая принимает ключ идемпотентности. Видимость — `payrollView`.
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import { employeeAssignments, employeeRates, employeeRequests, employees, legalEntities, locations, users, viewLog, workers } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { approvalVacancy } from '@/domain/money';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { detectDeadSouls } from './deadSouls';
import { allRates, assignmentAt, assignmentsOf, businessToday, hashSecret, isForeignCitizenship, isMonth, monthOf, normalizePhone, rateAt } from './shared';
import { EMPLOYMENT_KINDS, PERCENT_BASES, RATE_KINDS, REQUEST_DECISIONS, type EmployeeCard, type EmployeeRequestKind, type EmployeeRequestStatus, type RequestDecision } from './types';
import { payrollView, projectEmployee, type EmployeeRowData } from './view';

const uuid = z.uuid('errors.field.invalid');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid');
const monthStr = z.string().refine(isMonth, 'errors.field.invalid');
const text = (max: number) => z.string().trim().max(max);
const MAX_KOPECKS = Number.MAX_SAFE_INTEGER;
const MAX_NORM_DAYS = 31;

export const rateSchema = z.object({
  kind: z.enum(RATE_KINDS),
  amount: z.number().int('errors.field.invalid').positive('errors.field.invalid').max(MAX_KOPECKS).nullish(),
  percent: z.number().positive('errors.field.invalid').max(100, 'errors.field.invalid').nullish(),
  percentBase: z.enum(PERCENT_BASES).nullish(),
  normDays: z.number().int().min(1).max(MAX_NORM_DAYS).nullish(),
  effectiveFrom: isoDate,
}).superRefine((r, c) => {
  if (r.kind === 'percent') {
    if (!r.percent) c.addIssue({ code: 'custom', path: ['percent'], message: 'errors.field.required' });
    if (!r.percentBase) c.addIssue({ code: 'custom', path: ['percentBase'], message: 'errors.field.required' });
  } else if (!r.amount) c.addIssue({ code: 'custom', path: ['amount'], message: 'errors.field.required' });
});
export type RateInput = z.input<typeof rateSchema>;

const hireSchema = z.object({
  idempotencyKey: uuid,
  fullName: text(200).min(1, 'errors.field.required'),
  phone: text(40).nullish(),
  position: text(120).min(1, 'errors.field.required'),
  employment: z.enum(EMPLOYMENT_KINDS),
  locationId: uuid.nullable(),
  employerLegalEntityId: uuid.nullish(),
  citizenship: text(80).nullish(),
  workBasis: text(200).nullish(),
  conditions: text(1000).nullish(),
  inn: text(20).nullish(),
  card: text(40).nullish(),
  passport: text(40).nullish(),
  hireDate: isoDate,
  rate: rateSchema.nullish(),
  userId: uuid.nullish(),
  workerId: uuid.nullish(),
});
export type HireInput = z.input<typeof hireSchema>;

type Payload = { rate?: RateInput | null; locationId?: Id | null; fromMonth?: string; toLocationId?: Id | null;
  patch?: { position?: string; conditions?: string | null; workBasis?: string | null; employerLegalEntityId?: Id | null } };

const REPLAY_TAKEN = 'ledger.idempotencyKeyTaken';

async function loadEmployee(tx: Tx, id: Id) {
  const [row] = await tx.select().from(employees).where(eq(employees.id, id));
  return row ?? null;
}

/** Строка сотрудника для проекции: текущая точка на месяц, ставка на дату. */
async function rowFor(tx: Tx, e: typeof employees.$inferSelect, month: string, today: string, assigns?: Awaited<ReturnType<typeof assignmentsOf>>): Promise<EmployeeRowData> {
  const rows = (assigns ?? (await assignmentsOf(tx, [e.id]))).get(e.id) ?? [];
  const rates = await allRates(tx, e.id);
  return { id: e.id, fullName: e.fullName, phone: e.phoneNorm, position: e.position, employment: e.employment, status: e.status,
    locationId: assignmentAt(rows, month)?.locationId ?? null, employerLegalEntityId: e.employerLegalEntityId, citizenship: e.citizenship,
    workBasis: e.workBasis, conditions: e.conditions, hireDate: e.hireDate, userId: e.userId, workerId: e.workerId,
    rates, currentRate: await rateAt(tx, e.id, today) };
}

async function insertRate(tx: Tx, ctx: Ctx, args: { employeeId: Id; rate: RateInput; approvedBy: Id | null; requestId?: Id | null; key?: string | null }) {
  const r = args.rate;
  await tx.insert(employeeRates).values({ employeeId: args.employeeId, kind: r.kind, amount: r.kind === 'percent' ? null : (r.amount ?? null),
    percent: r.kind === 'percent' ? (r.percent ?? null) : null, percentBase: r.kind === 'percent' ? (r.percentBase ?? null) : null,
    normDays: r.normDays ?? null, effectiveFrom: r.effectiveFrom, approvedByUserId: args.approvedBy, requestId: args.requestId ?? null,
    authorUserId: ctx.actor.userId, idempotencyKey: args.key ?? null, createdAt: ctx.now });
}

async function insertAssignment(tx: Tx, ctx: Ctx, args: { employeeId: Id; locationId: Id | null; fromMonth: string; key?: string | null }) {
  await tx.insert(employeeAssignments).values({ employeeId: args.employeeId, locationId: args.locationId, fromMonth: args.fromMonth,
    authorUserId: ctx.actor.userId, idempotencyKey: args.key ?? null, createdAt: ctx.now });
}

/** ИП-работодатель должен быть в справочнике ИП; пустой — не проверяется. */
async function assertEmployerExists(tx: Tx, legalEntityId: Id | null | undefined): Promise<void> {
  if (legalEntityId && (await tx.select({ id: legalEntities.id }).from(legalEntities).where(eq(legalEntities.id, legalEntityId))).length === 0) fail('NOT_FOUND', 'payroll.err.employerNotFound');
}

async function assertLocationExists(tx: Tx, locationId: Id | null): Promise<void> {
  if (locationId && (await tx.select({ id: locations.id }).from(locations).where(eq(locations.id, locationId))).length === 0) fail('NOT_FOUND', 'payroll.err.locationNotFound');
}

/** Автор — гл. бухгалтер или учредитель: проверка пройдена им же (заявка гл. бухгалтера считается проверенной). */
const isSelfChecking = (ctx: Ctx) => ctx.actor.role === 'chief_accountant' || ctx.actor.role === 'admin';

async function createRequest(tx: Tx, ctx: Ctx, args: { kind: EmployeeRequestKind; employeeId: Id; payload: Payload; key: string }): Promise<{ id: Id; status: EmployeeRequestStatus }> {
  const selfChecked = isSelfChecking(ctx);
  const { chiefVacant: vacant } = await approvalVacancy(tx, ctx.actor);
  const status: EmployeeRequestStatus = selfChecked ? 'checked' : 'submitted';
  const [row] = await tx.insert(employeeRequests).values({ kind: args.kind, employeeId: args.employeeId, payload: args.payload, status,
    authorUserId: ctx.actor.userId, checkedByUserId: selfChecked ? ctx.actor.userId : null, checkedAt: selfChecked ? ctx.now : null,
    roleVacant: vacant, idempotencyKey: args.key, createdAt: ctx.now }).returning({ id: employeeRequests.id });
  await recordEntityEvent(tx, ctx, { entity: 'employee_request', entityId: row.id, kind: 'submitted', toStatus: 'submitted', data: { requestKind: args.kind } });
  if (selfChecked) await recordEntityEvent(tx, ctx, { entity: 'employee_request', entityId: row.id, kind: 'checked', fromStatus: 'submitted', toStatus: 'checked', data: { vacant } });
  return { id: row.id, status };
}

async function replayRequest(tx: Tx, ctx: Ctx, key: string) {
  const [r] = await tx.select().from(employeeRequests).where(eq(employeeRequests.idempotencyKey, key));
  if (!r) return null;
  if (r.authorUserId !== ctx.actor.userId) fail('CONFLICT', REPLAY_TAKEN);
  return r;
}

export type SubmitEmployeeResult = { employeeId: Id; requestId: Id; status: EmployeeRequestStatus };

/** Заявка на приём (M-69): карточка со статусом «pending» + заявка; всегда два шага — гл. бухгалтер, учредитель. Управляющий — только своей точки. */
export async function submitEmployee(ctx: Ctx, input: HireInput): Promise<Result<SubmitEmployeeResult>> {
  const parsed = hireSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  if (!can(ctx.actor, 'payroll.employee.request', { locationId: s.locationId ?? undefined })) return err('FORBIDDEN');
  const fields = (field: string, key: string) => err('VALIDATION', 'errors.validation', { fields: { [field]: key } });
  if (s.employment === 'official' && ctx.actor.role === 'point_manager') return err('FORBIDDEN', 'payroll.err.officialByBookkeeping');
  if ((s.userId || s.workerId) && !can(ctx.actor, 'payroll.dismiss.prepare')) return err('FORBIDDEN');
  if (s.employment === 'official' && !s.employerLegalEntityId) return fields('employerLegalEntityId', 'payroll.err.employerRequired');
  if (s.employment === 'unofficial' && isForeignCitizenship(s.citizenship)) return fields('employment', 'payroll.err.foreignOfficialOnly');
  if (s.phone && !normalizePhone(s.phone)) return fields('phone', 'errors.field.invalid');
  return catchFailure(() => withTx(async (tx) => {
    const replay = await replayRequest(tx, ctx, s.idempotencyKey);
    if (replay) return { ok: true as const, data: { employeeId: replay.employeeId, requestId: replay.id, status: replay.status }, replayed: true };
    await assertLocationExists(tx, s.locationId);
    await assertEmployerExists(tx, s.employerLegalEntityId);
    for (const [col, id] of [['userId', s.userId], ['workerId', s.workerId]] as const) {
      if (!id) continue;
      const exists = col === 'userId' ? await tx.select({ id: users.id }).from(users).where(eq(users.id, id))
        : await tx.select({ id: workers.id }).from(workers).where(eq(workers.id, id));
      if (exists.length === 0) return fields(col, 'payroll.err.linkNotFound');
      const [taken] = await tx.select({ id: employees.id }).from(employees).where(eq(col === 'userId' ? employees.userId : employees.workerId, id));
      if (taken) return err('CONFLICT', 'payroll.err.alreadyLinked', { meta: { employeeId: taken.id } });
    }
    const [emp] = await tx.insert(employees).values({ fullName: s.fullName, phoneNorm: normalizePhone(s.phone), position: s.position, employment: s.employment,
      employerLegalEntityId: s.employerLegalEntityId ?? null, citizenship: s.citizenship ?? null, workBasis: s.workBasis ?? null,
      conditions: s.conditions ?? null, cardHash: hashSecret(s.card), passportHash: hashSecret(s.passport), inn: s.inn ?? null, hireDate: s.hireDate,
      status: 'pending', userId: s.userId ?? null, workerId: s.workerId ?? null, createdByUserId: ctx.actor.userId, createdAt: ctx.now }).returning({ id: employees.id });
    await insertAssignment(tx, ctx, { employeeId: emp.id, locationId: s.locationId, fromMonth: monthOf(s.hireDate) });
    await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: emp.id, kind: 'created', toStatus: 'pending' });
    const request = await createRequest(tx, ctx, { kind: 'hire', employeeId: emp.id, key: s.idempotencyKey,
      payload: { rate: s.rate ?? null, locationId: s.locationId, fromMonth: monthOf(s.hireDate) } });
    await detectDeadSouls(tx, ctx, emp.id);
    return ok({ employeeId: emp.id, requestId: request.id, status: request.status });
  }));
}

async function applyRequest(tx: Tx, ctx: Ctx, req: typeof employeeRequests.$inferSelect): Promise<void> {
  const p = req.payload as Payload;
  const emp = await loadEmployee(tx, req.employeeId);
  if (!emp) fail('NOT_FOUND', 'payroll.err.employeeNotFound');
  if (req.kind === 'hire') {
    await tx.update(employees).set({ status: 'active' }).where(eq(employees.id, emp.id));
    await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: emp.id, kind: 'activated', fromStatus: emp.status, toStatus: 'active' });
    if (p.rate) await insertRate(tx, ctx, { employeeId: emp.id, rate: p.rate, approvedBy: ctx.actor.userId, requestId: req.id, key: `req:${req.id}` });
  } else if (req.kind === 'rate' && p.rate) {
    await insertRate(tx, ctx, { employeeId: emp.id, rate: p.rate, approvedBy: ctx.actor.userId, requestId: req.id, key: `req:${req.id}` });
  } else if (req.kind === 'transfer' && p.fromMonth) {
    await insertAssignment(tx, ctx, { employeeId: emp.id, locationId: p.toLocationId ?? null, fromMonth: p.fromMonth, key: `req:${req.id}` });
  } else if (req.kind === 'conditions' && p.patch) {
    await tx.update(employees).set({ ...(p.patch.position ? { position: p.patch.position } : {}),
      ...(p.patch.conditions !== undefined ? { conditions: p.patch.conditions } : {}), ...(p.patch.workBasis !== undefined ? { workBasis: p.patch.workBasis } : {}),
      ...(p.patch.employerLegalEntityId !== undefined ? { employerLegalEntityId: p.patch.employerLegalEntityId } : {}) }).where(eq(employees.id, emp.id));
  }
  await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: emp.id, kind: `request_${req.kind}_applied`, data: { requestId: req.id } });
}

/** Внутренняя: учредитель принимает заявку без второго шага (импорт учредителя, M-71): статус «подтверждена» и применение. */
export async function approveRequestAsFounder(tx: Tx, ctx: Ctx, requestId: Id): Promise<void> {
  const [req] = await tx.select().from(employeeRequests).where(eq(employeeRequests.id, requestId)).for('update');
  if (!req) fail('NOT_FOUND');
  await tx.update(employeeRequests).set({ status: 'approved', decidedByUserId: ctx.actor.userId, decidedAt: ctx.now, roleVacant: (await approvalVacancy(tx, ctx.actor)).chiefVacant }).where(eq(employeeRequests.id, req.id));
  await recordEntityEvent(tx, ctx, { entity: 'employee_request', entityId: req.id, kind: 'approve', fromStatus: req.status, toStatus: 'approved', data: { founderImport: true } });
  await applyRequest(tx, ctx, req);
}

const decideSchema = z.object({ requestId: uuid, decision: z.enum(REQUEST_DECISIONS), comment: text(500).nullish() });

type RequestRowDb = typeof employeeRequests.$inferSelect;
/** Исход шага: следующий статус и отметка «роль гл. бухгалтера пустует»; отказ — готовый `Result`. */
type StepOutcome = { next: EmployeeRequestStatus; vacant: boolean } | { refusal: Result<never> };

const stateConflict = (req: RequestRowDb): StepOutcome => ({ refusal: err('CONFLICT', 'payroll.err.requestState', { meta: { status: req.status } }) });
const refused = (code: 'FORBIDDEN'): StepOutcome => ({ refusal: err(code) });
/** Отказ в праве на шаг: автору своей заявки — с понятным ключом, прочим — безымянный. */
const refusedFor = (ctx: Ctx, req: RequestRowDb): StepOutcome =>
  req.authorUserId === ctx.actor.userId ? { refusal: err('FORBIDDEN', 'payroll.err.ownRequest') } : refused('FORBIDDEN');

/** «Проверено» — гл. бухгалтер; учредитель проходит шаг, только если гл. бухгалтера нет (правило `approvalVacancy`, общее с деньгами). */
async function checkStep(tx: Tx, ctx: Ctx, req: RequestRowDb): Promise<StepOutcome> {
  if (!can(ctx.actor, 'approval.check', { authorUserId: req.authorUserId })) return refusedFor(ctx, req);
  if (req.status !== 'submitted') return stateConflict(req);
  const { chiefVacant } = await approvalVacancy(tx, ctx.actor);
  return { next: 'checked', vacant: req.roleVacant || chiefVacant };
}

/**
 * «Подтвердить» — учредитель после проверки. Один человек — один шаг: проверивший не подтверждает, пока гл. бухгалтер есть.
 * Пустует роль — учредитель проходит оба шага, единственный — даже своей заявки.
 */
async function approveStep(tx: Tx, ctx: Ctx, req: RequestRowDb): Promise<StepOutcome> {
  const { chiefVacant, soleFounder } = await approvalVacancy(tx, ctx.actor);
  if (!can(ctx.actor, 'approval.final', { authorUserId: req.authorUserId }) && !soleFounder) return refusedFor(ctx, req);
  const skipsCheck = req.status === 'submitted' && chiefVacant;
  if (req.status !== 'checked' && !skipsCheck) return stateConflict(req);
  const repeatsOwnStep = req.checkedByUserId === ctx.actor.userId;
  if (repeatsOwnStep && !chiefVacant) return { refusal: err('FORBIDDEN', 'payroll.err.noOwnStep') };
  return { next: 'approved', vacant: req.roleVacant || (chiefVacant && (soleFounder || skipsCheck || repeatsOwnStep)) };
}

/** «Вернуть» и «отклонить» — на любом открытом шаге, правом проверки. */
function closeStep(ctx: Ctx, req: RequestRowDb, decision: 'return' | 'reject'): StepOutcome {
  if (!can(ctx.actor, 'approval.check', { authorUserId: req.authorUserId })) return refusedFor(ctx, req);
  if (req.status !== 'submitted' && req.status !== 'checked') return stateConflict(req);
  return { next: decision === 'return' ? 'returned' : 'rejected', vacant: req.roleVacant };
}

/**
 * Решение по заявке: «проверено» (гл. бухгалтер), «подтвердить» (учредитель), «вернуть» и «отклонить» — на любом шаге, с комментарием.
 * Автор не делает шагов своей заявки; один человек — один шаг, кроме пустующей роли гл. бухгалтера (`checkStep`, `approveStep`).
 */
export async function decideEmployeeRequest(ctx: Ctx, input: z.input<typeof decideSchema>): Promise<Result<{ status: EmployeeRequestStatus }>> {
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  const decision: RequestDecision = s.decision;
  if ((decision === 'return' || decision === 'reject') && !s.comment?.trim()) return err('VALIDATION', 'errors.validation', { fields: { comment: 'errors.field.required' } });
  return catchFailure(() => withTx(async (tx) => {
    const [req] = await tx.select().from(employeeRequests).where(eq(employeeRequests.id, s.requestId)).for('update');
    if (!req) return err('NOT_FOUND');
    const outcome = decision === 'check' ? await checkStep(tx, ctx, req) : decision === 'approve' ? await approveStep(tx, ctx, req) : closeStep(ctx, req, decision);
    if ('refusal' in outcome) return outcome.refusal;
    const { next, vacant } = outcome;
    const isStep = decision === 'check';
    await tx.update(employeeRequests).set({ status: next, roleVacant: vacant, comment: s.comment ?? req.comment,
      ...(isStep ? { checkedByUserId: ctx.actor.userId, checkedAt: ctx.now } : { decidedByUserId: ctx.actor.userId, decidedAt: ctx.now }) })
      .where(eq(employeeRequests.id, req.id));
    await recordEntityEvent(tx, ctx, { entity: 'employee_request', entityId: req.id, kind: decision, fromStatus: req.status, toStatus: next, reason: s.comment ?? null });
    if (next === 'approved') await applyRequest(tx, ctx, req);
    if (req.kind === 'hire' && (next === 'returned' || next === 'rejected')) {
      await tx.update(employees).set({ status: next }).where(eq(employees.id, req.employeeId));
      await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: req.employeeId, kind: next, toStatus: next, reason: s.comment ?? null });
    }
    return ok({ status: next });
  }));
}

/** Автор снова отправляет возвращённую заявку (на приём — вместе с карточкой). */
export async function resubmitEmployeeRequest(ctx: Ctx, input: { requestId: Id }): Promise<Result<{ status: EmployeeRequestStatus }>> {
  const parsed = z.object({ requestId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const [req] = await tx.select().from(employeeRequests).where(eq(employeeRequests.id, parsed.data.requestId)).for('update');
    if (!req) return err('NOT_FOUND');
    if (req.authorUserId !== ctx.actor.userId) return err('FORBIDDEN');
    if (req.status !== 'returned') return err('CONFLICT', 'payroll.err.requestState', { meta: { status: req.status } });
    const next: EmployeeRequestStatus = isSelfChecking(ctx) ? 'checked' : 'submitted';
    await tx.update(employeeRequests).set({ status: next, comment: null }).where(eq(employeeRequests.id, req.id));
    await recordEntityEvent(tx, ctx, { entity: 'employee_request', entityId: req.id, kind: 'resubmitted', fromStatus: 'returned', toStatus: next });
    if (req.kind === 'hire') await tx.update(employees).set({ status: 'pending' }).where(eq(employees.id, req.employeeId));
    return ok({ status: next });
  }));
}

const changeSchema = z.discriminatedUnion('kind', [
  z.object({ idempotencyKey: uuid, employeeId: uuid, kind: z.literal('rate'), rate: rateSchema }),
  z.object({ idempotencyKey: uuid, employeeId: uuid, kind: z.literal('conditions'), patch: z.object({ position: text(120).min(1).optional(),
    conditions: text(1000).nullish(), workBasis: text(200).nullish(), employerLegalEntityId: uuid.nullish() }) }),
]);
export type EmployeeChangeInput = z.input<typeof changeSchema>;
export type ChangeResult = { applied: boolean; requestId: Id | null };

/**
 * Ставка «действует с» или условия (M-72). Учредитель применяет сразу; управляющий своей точки и гл. бухгалтер — заявкой в два шага
 * (заявка гл. бухгалтера уже проверена). Старые ставки остаются в архиве: новая — новая запись.
 */
export async function requestEmployeeChange(ctx: Ctx, input: EmployeeChangeInput): Promise<Result<ChangeResult>> {
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure<ChangeResult>(() => withTx(async (tx) => {
    const emp = await loadEmployee(tx, s.employeeId);
    if (!emp) return err('NOT_FOUND', 'payroll.err.employeeNotFound');
    const month = monthOf(await businessToday(ctx.now));
    const locationId = assignmentAt((await assignmentsOf(tx, [emp.id])).get(emp.id) ?? [], month)?.locationId ?? null;
    if (!can(ctx.actor, 'payroll.employee.request', { locationId: locationId ?? undefined })) return err('FORBIDDEN');
    const [replayRate] = await tx.select({ author: employeeRates.authorUserId }).from(employeeRates).where(eq(employeeRates.idempotencyKey, s.idempotencyKey));
    if (replayRate) {
      if (replayRate.author !== ctx.actor.userId) fail('CONFLICT', REPLAY_TAKEN);
      return { ok: true as const, data: { applied: true, requestId: null }, replayed: true };
    }
    const replay = await replayRequest(tx, ctx, s.idempotencyKey);
    if (replay) return { ok: true as const, data: { applied: replay.status === 'approved', requestId: replay.id }, replayed: true };
    if (s.kind === 'rate' && s.rate.effectiveFrom < `${month}-01`) return err('VALIDATION', 'errors.validation', { fields: { effectiveFrom: 'payroll.err.ratePast' } });
    if (s.kind === 'conditions') await assertEmployerExists(tx, s.patch.employerLegalEntityId);
    if (ctx.actor.role === 'admin') {
      if (s.kind === 'rate') await insertRate(tx, ctx, { employeeId: emp.id, rate: s.rate, approvedBy: ctx.actor.userId, key: s.idempotencyKey });
      else {
        await tx.update(employees).set({ ...(s.patch.position ? { position: s.patch.position } : {}),
          ...(s.patch.conditions !== undefined ? { conditions: s.patch.conditions } : {}), ...(s.patch.workBasis !== undefined ? { workBasis: s.patch.workBasis } : {}),
          ...(s.patch.employerLegalEntityId !== undefined ? { employerLegalEntityId: s.patch.employerLegalEntityId } : {}) }).where(eq(employees.id, emp.id));
      }
      await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: emp.id, kind: `${s.kind}_changed` });
      return ok({ applied: true, requestId: null });
    }
    const payload: Payload = s.kind === 'rate' ? { rate: s.rate } : { patch: s.patch };
    const request = await createRequest(tx, ctx, { kind: s.kind, employeeId: emp.id, payload, key: s.idempotencyKey });
    return ok({ applied: false, requestId: request.id });
  }));
}

const transferSchema = z.object({ idempotencyKey: uuid, employeeId: uuid, toLocationId: uuid.nullable(), fromMonth: monthStr });

/** Перевод с 1-го числа месяца (M-72): прошлое остаётся за прежней точкой. Учредитель — сразу, остальные — заявкой. */
export async function transferEmployee(ctx: Ctx, input: z.input<typeof transferSchema>): Promise<Result<ChangeResult>> {
  const parsed = transferSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  return catchFailure<ChangeResult>(() => withTx(async (tx) => {
    const emp = await loadEmployee(tx, s.employeeId);
    if (!emp) return err('NOT_FOUND', 'payroll.err.employeeNotFound');
    const today = await businessToday(ctx.now);
    const locationId = assignmentAt((await assignmentsOf(tx, [emp.id])).get(emp.id) ?? [], monthOf(today))?.locationId ?? null;
    if (!can(ctx.actor, 'payroll.employee.request', { locationId: locationId ?? undefined })) return err('FORBIDDEN');
    const [replayA] = await tx.select({ author: employeeAssignments.authorUserId }).from(employeeAssignments).where(eq(employeeAssignments.idempotencyKey, s.idempotencyKey));
    if (replayA) {
      if (replayA.author !== ctx.actor.userId) fail('CONFLICT', REPLAY_TAKEN);
      return { ok: true as const, data: { applied: true, requestId: null }, replayed: true };
    }
    const replay = await replayRequest(tx, ctx, s.idempotencyKey);
    if (replay) return { ok: true as const, data: { applied: replay.status === 'approved', requestId: replay.id }, replayed: true };
    if (s.fromMonth < monthOf(today)) return err('VALIDATION', 'errors.validation', { fields: { fromMonth: 'payroll.err.transferPast' } });
    await assertLocationExists(tx, s.toLocationId);
    if (ctx.actor.role === 'admin') {
      await insertAssignment(tx, ctx, { employeeId: emp.id, locationId: s.toLocationId, fromMonth: s.fromMonth, key: s.idempotencyKey });
      await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: emp.id, kind: 'transferred', data: { toLocationId: s.toLocationId, fromMonth: s.fromMonth } });
      return ok({ applied: true, requestId: null });
    }
    const request = await createRequest(tx, ctx, { kind: 'transfer', employeeId: emp.id, key: s.idempotencyKey, payload: { toLocationId: s.toLocationId, fromMonth: s.fromMonth } });
    return ok({ applied: false, requestId: request.id });
  }));
}

/** Отмена перевода до даты: строка-отмена с `cancels_id`. Учредитель и гл. бухгалтер; уже вступивший перевод — CONFLICT. */
export async function cancelTransfer(ctx: Ctx, input: { idempotencyKey: string; assignmentId: Id }): Promise<Result<{ cancelledId: Id }>> {
  const parsed = z.object({ idempotencyKey: uuid, assignmentId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (ctx.actor.role !== 'admin' && !can(ctx.actor, 'payroll.dismiss.prepare')) return err('FORBIDDEN');
  const s = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const [replay] = await tx.select().from(employeeAssignments).where(eq(employeeAssignments.idempotencyKey, s.idempotencyKey));
    if (replay) {
      if (replay.authorUserId !== ctx.actor.userId) fail('CONFLICT', REPLAY_TAKEN);
      return { ok: true as const, data: { cancelledId: replay.cancelsId as Id }, replayed: true };
    }
    const [target] = await tx.select().from(employeeAssignments).where(eq(employeeAssignments.id, s.assignmentId));
    if (!target || target.cancelsId) return err('NOT_FOUND');
    const [already] = await tx.select({ id: employeeAssignments.id }).from(employeeAssignments).where(eq(employeeAssignments.cancelsId, target.id));
    if (already) return err('CONFLICT', 'payroll.err.alreadyCancelled');
    const today = await businessToday(ctx.now);
    if (target.fromMonth <= monthOf(today)) return err('CONFLICT', 'payroll.err.transferStarted');
    await tx.insert(employeeAssignments).values({ employeeId: target.employeeId, locationId: target.locationId, fromMonth: target.fromMonth,
      cancelsId: target.id, authorUserId: ctx.actor.userId, idempotencyKey: s.idempotencyKey, createdAt: ctx.now });
    await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: target.employeeId, kind: 'transfer_cancelled', data: { assignmentId: target.id } });
    return ok({ cancelledId: target.id });
  }));
}

/** Связь карточки с учёткой или работником с PIN: одна карточка на человека. Гл. бухгалтер и учредитель. */
export async function linkEmployeeAccount(ctx: Ctx, input: { employeeId: Id; userId?: Id | null; workerId?: Id | null }): Promise<Result<{ employeeId: Id }>> {
  const parsed = z.object({ employeeId: uuid, userId: uuid.nullish(), workerId: uuid.nullish() }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'payroll.dismiss.prepare')) return err('FORBIDDEN');
  const s = parsed.data;
  if (!s.userId && !s.workerId) return err('VALIDATION', 'errors.validation', { fields: { userId: 'errors.field.required' } });
  return catchFailure(() => withTx(async (tx) => {
    const emp = await loadEmployee(tx, s.employeeId);
    if (!emp) return err('NOT_FOUND', 'payroll.err.employeeNotFound');
    for (const [col, id] of [[employees.userId, s.userId], [employees.workerId, s.workerId]] as const) {
      if (!id) continue;
      const [taken] = await tx.select({ id: employees.id }).from(employees).where(and(eq(col, id), ne(employees.id, emp.id)));
      if (taken) return err('CONFLICT', 'payroll.err.alreadyLinked', { meta: { employeeId: taken.id } });
    }
    await tx.update(employees).set({ ...(s.userId ? { userId: s.userId } : {}), ...(s.workerId ? { workerId: s.workerId } : {}) }).where(eq(employees.id, emp.id));
    await recordEntityEvent(tx, ctx, { entity: 'employee', entityId: emp.id, kind: 'linked', data: { userId: s.userId ?? null, workerId: s.workerId ?? null } });
    return ok({ employeeId: emp.id });
  }));
}

/** Учётки и работники, у которых ещё нет карточки: ERP предлагает завести её (M-69). */
export async function listUnlinkedAccounts(ctx: Ctx): Promise<Result<{ users: { id: Id; name: string }[]; workers: { id: Id; name: string; locationId: Id }[] }>> {
  if (!can(ctx.actor, 'payroll.dismiss.prepare')) return err('FORBIDDEN');
  return withTx(async (tx) => {
    const linkedU = (await tx.select({ id: employees.userId }).from(employees)).map((r) => r.id).filter(Boolean) as Id[];
    const linkedW = (await tx.select({ id: employees.workerId }).from(employees)).map((r) => r.id).filter(Boolean) as Id[];
    const us = (await tx.select({ id: users.id, name: users.fullName }).from(users).where(eq(users.isActive, true))).filter((u) => !linkedU.includes(u.id));
    const ws = (await tx.select({ id: workers.id, name: workers.fullName, locationId: workers.locationId }).from(workers).where(eq(workers.isActive, true))).filter((u) => !linkedW.includes(u.id));
    return ok({ users: us, workers: ws });
  });
}

export type EmployeeFilter = { locationId?: Id | null; search?: string; status?: EmployeeCard['status'][]; month?: string };

/** Список сотрудников с проекцией по роли; чужие строки не попадают в ответ вообще. */
export async function listEmployees(ctx: Ctx, filter: EmployeeFilter = {}): Promise<Result<EmployeeCard[]>> {
  return withTx(async (tx) => {
    const today = await businessToday(ctx.now);
    const month = filter.month ?? monthOf(today);
    const all = await tx.select().from(employees).where(filter.status?.length ? inArray(employees.status, filter.status) : undefined).orderBy(employees.fullName);
    const assigns = await assignmentsOf(tx, all.map((e) => e.id));
    const needle = filter.search?.trim().toLowerCase();
    const cards: EmployeeCard[] = [];
    for (const e of all) {
      const locationId = assignmentAt(assigns.get(e.id) ?? [], month)?.locationId ?? null;
      const view = payrollView(ctx.actor, { employment: e.employment, employerLegalEntityId: e.employerLegalEntityId, locationId });
      if (!view) continue;
      if (filter.locationId !== undefined && locationId !== filter.locationId) continue;
      if (needle && !`${e.fullName} ${e.position}`.toLowerCase().includes(needle)) continue;
      cards.push(projectEmployee(await rowFor(tx, e, month, today, assigns), view));
    }
    return ok(cards);
  });
}

/** Виды без права на историю точек видят только текущее назначение. */
function currentAssignments(rows: Parameters<typeof assignmentAt>[0], month: string): EmployeeDetails['assignments'] {
  const current = assignmentAt(rows, month);
  return current ? [{ id: current.id, locationId: current.locationId, fromMonth: current.fromMonth, cancelled: false }] : [];
}

export type EmployeeDetails = { card: EmployeeCard; assignments: { id: Id; locationId: Id | null; fromMonth: string; cancelled: boolean }[]; rates: EmployeeCard['currentRate'][] };

/** Карточка по id: нет права — FORBIDDEN даже по прямой ссылке; открытие пишется в журнал просмотров (M-85). */
export async function getEmployee(ctx: Ctx, input: { employeeId: Id }): Promise<Result<EmployeeDetails>> {
  const parsed = z.object({ employeeId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const e = await loadEmployee(tx, parsed.data.employeeId);
    if (!e) return err('NOT_FOUND', 'payroll.err.employeeNotFound');
    const today = await businessToday(ctx.now);
    const assigns = await assignmentsOf(tx, [e.id]);
    const rows = assigns.get(e.id) ?? [];
    const locationId = assignmentAt(rows, monthOf(today))?.locationId ?? null;
    const view = payrollView(ctx.actor, { employment: e.employment, employerLegalEntityId: e.employerLegalEntityId, locationId });
    if (!view) return err('FORBIDDEN');
    await tx.insert(viewLog).values({ userId: ctx.actor.userId, entity: 'employee', entityId: e.id, at: ctx.now });
    const row = await rowFor(tx, e, monthOf(today), today, assigns);
    const cancelled = new Set(rows.map((r) => r.cancelsId).filter(Boolean));
    return ok({ card: projectEmployee(row, view),
      assignments: view === 'full' ? rows.filter((r) => !r.cancelsId).map((r) => ({ id: r.id, locationId: r.locationId, fromMonth: r.fromMonth, cancelled: cancelled.has(r.id) }))
        : currentAssignments(rows, monthOf(today)),
      rates: view === 'full' ? [...row.rates] : [] });
  });
}

export type RequestRow = { id: Id; kind: EmployeeRequestKind; status: EmployeeRequestStatus; employeeId: Id; employeeName: string; locationId: Id | null;
  authorUserId: Id; comment: string | null; roleVacant: boolean; createdAt: Date };

/** Заявки сотрудников: учредитель и гл. бухгалтер — все, управляющий — по своей точке; остальным — пусто. */
export async function listEmployeeRequests(ctx: Ctx, filter: { status?: EmployeeRequestStatus[] } = {}): Promise<Result<RequestRow[]>> {
  if (ctx.actor.role !== 'admin' && ctx.actor.role !== 'chief_accountant' && ctx.actor.role !== 'point_manager') return err('FORBIDDEN');
  return withTx(async (tx) => {
    const today = await businessToday(ctx.now);
    const rows = await tx.select({ r: employeeRequests, name: employees.fullName }).from(employeeRequests)
      .innerJoin(employees, eq(employees.id, employeeRequests.employeeId))
      .where(filter.status?.length ? inArray(employeeRequests.status, filter.status) : undefined).orderBy(desc(employeeRequests.createdAt));
    const assigns = await assignmentsOf(tx, rows.map((x) => x.r.employeeId));
    const out: RequestRow[] = [];
    for (const { r, name } of rows) {
      const locationId = assignmentAt(assigns.get(r.employeeId) ?? [], monthOf(today))?.locationId ?? null;
      if (ctx.actor.role === 'point_manager' && locationId !== ctx.actor.locationId) continue;
      out.push({ id: r.id, kind: r.kind, status: r.status, employeeId: r.employeeId, employeeName: name, locationId, authorUserId: r.authorUserId,
        comment: r.comment, roleVacant: r.roleVacant, createdAt: r.createdAt });
    }
    return ok(out);
  });
}

export type RateArchiveRow = { employeeId: Id; employeeName: string; rate: NonNullable<EmployeeCard['currentRate']>; isCurrent: boolean };

/** «Архив ставок»: все ставки всех сотрудников (старые остаются). Только `full`. */
export async function listRateArchive(ctx: Ctx, filter: { employeeId?: Id } = {}): Promise<Result<RateArchiveRow[]>> {
  if (ctx.actor.role !== 'admin' && ctx.actor.role !== 'chief_accountant') return err('FORBIDDEN');
  return withTx(async (tx) => {
    const today = await businessToday(ctx.now);
    const emps = await tx.select().from(employees).where(filter.employeeId ? eq(employees.id, filter.employeeId) : undefined).orderBy(employees.fullName);
    const out: RateArchiveRow[] = [];
    for (const e of emps) {
      const rates = await allRates(tx, e.id);
      const current = await rateAt(tx, e.id, today);
      for (const rate of rates) out.push({ employeeId: e.id, employeeName: e.fullName, rate, isCurrent: rate.id === current?.id });
    }
    return ok(out);
  });
}
