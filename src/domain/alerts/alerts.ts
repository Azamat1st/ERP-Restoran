// Тревоги (§11): поднять в транзакции причины, закрыть, список, действие админа, «Спросить» → объяснение.
import { and, asc, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { alertEvents, alerts, documents, locations, products, users } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import { can } from '@/domain/identity/permissions';
import { lockRow } from '@/domain/ledger/documents';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import { PAGE_DEFAULT_LIMIT, type Ctx, type DocType, type Id, type LocalDate, type Page, type PageReq, type Result } from '@/domain/platform/types';
import { decodeCursor, encodeCursor, notify, pageSchema } from './notifications';
import { seesMoney } from '@/domain/ledger/access';
import { alertPolicyOf, alertTypeDef, type AlertTypeDef } from './registry';
import { audienceUserIds, canResolveAlert, canSeeAlert, visibleAlertsCondition, alertWhere } from './audience';
import { ALERT_TYPES, type AlertDetail, type AlertStatus, type AlertType, type AlertView } from './types';

type AlertRow = typeof alerts.$inferSelect;
const ACTIVE: AlertStatus[] = ['open', 'waiting_explanation'];
const MS_PER_MINUTE = 60_000;
const uuid = z.uuid('errors.field.invalid');
const resolver = alias(users, 'resolver');
const employee = alias(users, 'employee');
const responsible = alias(users, 'responsible');

function selectViews(tx: Tx) {
  return tx.select({ a: alerts, locationName: locations.name, docType: documents.type, docNumber: documents.number, productName: products.name,
    responsibleName: responsible.fullName, resolverName: resolver.fullName, employeeName: employee.fullName }).from(alerts)
    .leftJoin(locations, eq(locations.id, alerts.locationId)).leftJoin(documents, eq(documents.id, alerts.documentId))
    .leftJoin(products, eq(products.id, alerts.productId)).leftJoin(responsible, eq(responsible.id, alerts.responsibleUserId))
    .leftJoin(resolver, eq(resolver.id, alerts.resolvedBy)).leftJoin(employee, eq(employee.id, alerts.resolutionEmployeeId));
}
type ViewRow = Awaited<ReturnType<ReturnType<typeof selectViews>['execute']>>[number];

async function toViews(tx: Tx, ctx: Ctx, rows: ViewRow[]): Promise<AlertView[]> {
  if (rows.length === 0) return [];
  const explained = await tx.select({ alertId: alertEvents.alertId, text: alertEvents.text, at: alertEvents.at, by: users.fullName }).from(alertEvents)
    .leftJoin(users, eq(users.id, alertEvents.actorUserId))
    .where(and(inArray(alertEvents.alertId, rows.map((r) => r.a.id)), eq(alertEvents.kind, 'explained'))).orderBy(asc(alertEvents.id));
  const escalatedRows = await tx.select({ alertId: alertEvents.alertId, at: alertEvents.at }).from(alertEvents)
    .where(and(inArray(alertEvents.alertId, rows.map((r) => r.a.id)), eq(alertEvents.kind, 'escalated')));
  const escalatedAt = new Map(escalatedRows.map((e) => [e.alertId, e.at.toISOString()]));
  const lastExplanation = new Map(explained.map((e) => [e.alertId, { text: e.text ?? '', at: e.at.toISOString(), by: e.by ?? '' }]));
  return rows.map((r) => {
    const a = r.a;
    const end = a.resolvedAt ?? ctx.now;
    const def = alertTypeDef(a.type);
    const shown = visibleData(def, a.data as Record<string, unknown>, seesMoney(ctx.actor));
    const base: AlertView = {
      id: a.id, type: a.type as AlertType, status: a.status, createdAt: a.createdAt.toISOString(),
      openMinutes: Math.max(0, Math.floor((end.getTime() - a.createdAt.getTime()) / MS_PER_MINUTE)),
      location: a.locationId ? { id: a.locationId, name: r.locationName ?? '' } : null,
      document: a.documentId && r.docType ? { id: a.documentId, type: r.docType as DocType, number: r.docNumber ?? 0 } : null,
      product: a.productId ? { id: a.productId, name: r.productName ?? '' } : null,
      responsible: a.responsibleUserId ? { userId: a.responsibleUserId, name: r.responsibleName ?? '' } : null,
      data: shown.data, details: shown.details, actions: [], explanation: lastExplanation.get(a.id) ?? null,
      escalatedAt: escalatedAt.get(a.id) ?? null,
      resolution: a.resolvedAt ? { actionId: a.resolvedAction ?? a.status, comment: a.resolutionComment, employeeName: r.employeeName,
        by: r.resolverName ?? '', at: a.resolvedAt.toISOString() } : null,
    };
    if (!ACTIVE.includes(a.status) || !def || !canResolveAlert(ctx.actor, a)) return base;
    const actions = def.actions.filter((d) => !d.availableWhen || d.availableWhen(base))
      .filter((d) => !(d.isAsk && a.status === 'waiting_explanation'))
      .map((d) => ({ id: d.id, labelKey: d.labelKey, needsComment: Boolean(d.needsComment), needsEmployee: Boolean(d.needsEmployee), isAsk: Boolean(d.isAsk) }));
    return { ...base, actions };
  });
}

/**
 * §9: тем, кто видит цены товара, — весь data; остальным — только объявленные видом поля без денег (format 'money' с moneyKind
 * 'goods', он по умолчанию) и их единицы (unitKey); денежные поля `moneyKind: 'finance'` видят все, кому видна тревога. Список разрешённых, а не запретных: ключ, который вид забыл объявить, не уходит ролям без денег.
 * details — объявленные поля data, что есть в тревоге.
 */
function visibleData(def: AlertTypeDef | null, data: Record<string, unknown>, money: boolean): { data: Record<string, unknown>; details: AlertDetail[] } {
  const fields = def?.fields ?? [];
  const allowed = new Set(fields.filter((f) => f.format !== 'money' || f.moneyKind === 'finance').flatMap((f) => (f.unitKey ? [f.key, f.unitKey] : [f.key])));
  const visible = Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => money || allowed.has(key)));
  const details = fields.flatMap((f): AlertDetail[] => {
    const value = visible[f.key];
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return [];
    const unit = f.unitKey ? visible[f.unitKey] : null;
    return [{ key: f.key, labelKey: f.labelKey, format: f.format, value, unit: typeof unit === 'string' ? unit : null,
      ...(f.valueKeyPrefix ? { valueKeyPrefix: f.valueKeyPrefix } : {}) }];
  });
  return { data: visible, details };
}

async function viewById(tx: Tx, ctx: Ctx, alertId: Id): Promise<AlertView | null> {
  const rows = await selectViews(tx).where(eq(alerts.id, alertId));
  return (await toViews(tx, ctx, rows))[0] ?? null;
}

const event = (tx: Tx, alertId: Id, at: Date, actorUserId: Id | null, kind: string, text: string | null = null) =>
  tx.insert(alertEvents).values({ alertId, at, actorUserId, kind, text });

/** Внутренняя: тревога в транзакции причины; повтор dedupeKey дубля не создаёт. Новая тревога уведомляет `audience` вида и ответственного. */
export async function raise(tx: Tx, args: { type: AlertType; dedupeKey: string; at: Date; locationId?: Id | null; documentId?: Id | null;
  productId?: Id | null; responsibleUserId?: Id | null; data: Record<string, unknown> }): Promise<{ alertId: Id; created: boolean }> {
  if (!alertTypeDef(args.type)) throw new Error(`Вид тревоги «${args.type}» не зарегистрирован в initDomain()`);
  const [row] = await tx.insert(alerts).values({ type: args.type, status: 'open', dedupeKey: args.dedupeKey, locationId: args.locationId ?? null,
    documentId: args.documentId ?? null, productId: args.productId ?? null, responsibleUserId: args.responsibleUserId ?? null, data: args.data,
    createdAt: args.at }).onConflictDoNothing({ target: alerts.dedupeKey }).returning({ id: alerts.id });
  if (!row) {
    const [existing] = await tx.select({ id: alerts.id }).from(alerts).where(eq(alerts.dedupeKey, args.dedupeKey));
    return { alertId: existing.id, created: false };
  }
  await event(tx, row.id, args.at, null, 'raised');
  const policy = alertPolicyOf(args.type);
  const recipients = new Set(await audienceUserIds(tx, policy.audience.filter((r) => !policy.onlyResponsible?.includes(r)),
    alertWhere({ locationId: args.locationId ?? null, data: args.data })));
  if (args.responsibleUserId) recipients.add(args.responsibleUserId);
  await notify(tx, { to: { userIds: [...recipients] }, kind: 'alert_new', payload: { alertId: row.id, type: args.type }, at: args.at });
  return { alertId: row.id, created: true };
}

/** Внутренняя: причина исчезла — тревога закрывается сама, с ключом причины. */
export async function autoClose(tx: Tx, args: { dedupeKey: string; reasonKey: string; at: Date }): Promise<void> {
  const closed = await tx.update(alerts).set({ status: 'auto_closed', resolvedAt: args.at, resolvedAction: 'auto_closed', resolutionComment: args.reasonKey })
    .where(and(eq(alerts.dedupeKey, args.dedupeKey), inArray(alerts.status, ACTIVE))).returning({ id: alerts.id });
  for (const c of closed) await event(tx, c.id, args.at, null, 'auto_closed', args.reasonKey);
}

/**
 * Внутренняя: «Спросить» — тревога ждёт объяснения, ответственному уходит просьба (её показывает listMyExplanationRequests).
 * Тот же путь у кнопки-«Спросить» и у вида, который просит объяснение сразу при подъёме (request_overdue, R27.1; actorUserId = null).
 */
export async function askExplanation(tx: Tx, a: { alertId: Id; type: string; responsibleUserId: Id; at: Date; actorUserId: Id | null;
  question: string | null }): Promise<void> {
  await tx.update(alerts).set({ status: 'waiting_explanation' }).where(eq(alerts.id, a.alertId));
  await event(tx, a.alertId, a.at, a.actorUserId, 'asked', a.question);
  await notify(tx, { to: { userIds: [a.responsibleUserId] }, kind: 'explanation_requested',
    payload: { alertId: a.alertId, type: a.type, question: a.question }, at: a.at });
}

async function lockAlert(tx: Tx, alertId: Id): Promise<AlertRow> {
  const [row] = await tx.select().from(alerts).where(eq(alerts.id, alertId)).for('update');
  if (!row) fail('NOT_FOUND');
  return row;
}

const actSchema = z.object({ alertId: uuid, actionId: z.string().min(1).max(50), comment: z.string().trim().max(1000).nullish(),
  employeeUserId: uuid.nullish() });

/** Команда учредителя и `resolvers` вида (в своей области): кнопка тревоги; «Спросить» → ждёт объяснения и уведомляет ответственного; остальные — решают, onAction владельца в той же транзакции. */
export async function act(ctx: Ctx, input: { alertId: Id; actionId: string; comment?: string | null; employeeUserId?: Id | null }): Promise<Result<AlertView>> {
  if (!can(ctx.actor, 'alerts.resolve')) return err('FORBIDDEN');
  const parsed = actSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { alertId, actionId } = parsed.data;
  const comment = parsed.data.comment || null;
  const employeeUserId = parsed.data.employeeUserId ?? null;
  return catchFailure(() => withTx(async (tx) => {
    // Порядок блокировок — сначала источник: у тревоги с документом кнопка берёт документ, потом тревогу. Запись, которая меняет документ,
    // закрывает его тревогу в конце (`autoClose`): в обратном порядке решение по тревоге и такая запись ждали бы друг друга накрест (40P01).
    const [bound] = await tx.select({ documentId: alerts.documentId }).from(alerts).where(eq(alerts.id, alertId));
    if (bound?.documentId) await lockRow(tx, bound.documentId);
    const row = await lockAlert(tx, alertId);
    if (!ACTIVE.includes(row.status)) {
      return err('CONFLICT', 'alerts.alreadyClosed', { meta: { status: row.status, at: row.resolvedAt?.toISOString() ?? null } });
    }
    if (!canResolveAlert(ctx.actor, row)) return err('FORBIDDEN');
    const view = (await viewById(tx, ctx, alertId))!;
    const action = view.actions.find((a) => a.id === actionId);
    if (!action) return err('VALIDATION', 'errors.validation', { fields: { actionId: 'alerts.actionUnavailable' } });
    if (action.needsComment && !comment) return err('VALIDATION', 'errors.validation', { fields: { comment: 'errors.field.required' } });
    if (action.needsEmployee) {
      if (!employeeUserId) return err('VALIDATION', 'errors.validation', { fields: { employeeUserId: 'errors.field.required' } });
      const [person] = await tx.select({ id: users.id }).from(users).where(eq(users.id, employeeUserId));
      if (!person) return err('VALIDATION', 'errors.validation', { fields: { employeeUserId: 'errors.field.invalid' } });
    }
    if (action.isAsk) {
      if (!row.responsibleUserId) return err('VALIDATION', 'errors.validation', { fields: { actionId: 'alerts.noResponsible' } });
      await askExplanation(tx, { alertId, type: row.type, responsibleUserId: row.responsibleUserId, at: ctx.now, actorUserId: ctx.actor.userId, question: comment });
    } else {
      await alertTypeDef(row.type)?.onAction?.(tx, ctx, view, actionId, { comment, employeeUserId });
      await tx.update(alerts).set({ status: 'resolved', resolvedAction: actionId, resolvedBy: ctx.actor.userId, resolvedAt: ctx.now,
        resolutionComment: comment, resolutionEmployeeId: employeeUserId }).where(eq(alerts.id, alertId));
      await event(tx, alertId, ctx.now, ctx.actor.userId, `resolved:${actionId}`, comment);
    }
    return ok((await viewById(tx, ctx, alertId))!);
  }));
}

/** Команда ответственного: объяснение возвращает тревогу админам (open) и уведомляет их. */
export async function explain(ctx: Ctx, input: { alertId: Id; text: string }): Promise<Result<AlertView>> {
  const parsed = z.object({ alertId: uuid, text: z.string().trim().min(1, 'errors.field.required').max(2000) }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { alertId, text } = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const row = await lockAlert(tx, alertId);
    // Админ не объясняет за ответственного: can() пропускает админа всегда, поэтому проверка — по самому ответственному.
    if (ctx.actor.role === 'admin' || !can(ctx.actor, 'alerts.explain', { responsibleUserId: row.responsibleUserId })) return err('FORBIDDEN');
    if (!ACTIVE.includes(row.status)) return err('CONFLICT', 'alerts.alreadyClosed', { meta: { status: row.status } });
    await tx.update(alerts).set({ status: 'open' }).where(eq(alerts.id, alertId));
    await event(tx, alertId, ctx.now, ctx.actor.userId, 'explained', text);
    await notify(tx, { to: { roles: ['admin'] }, kind: 'explanation_given', payload: { alertId, type: row.type }, at: ctx.now });
    return ok((await viewById(tx, ctx, alertId))!);
  }));
}

const listSchema = pageSchema.extend({
  status: z.array(z.enum(['open', 'waiting_explanation', 'resolved', 'auto_closed'])).optional(),
  type: z.array(z.enum(ALERT_TYPES)).optional(), locationId: uuid.optional(),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
});

/** Команда админа: старые сверху, по 50 с курсором; фильтры статус, вид, точка, период (дни — в часовом поясе бизнеса). */
export async function listAlerts(ctx: Ctx, input: PageReq & { status?: AlertStatus[]; type?: AlertType[]; locationId?: Id; from?: LocalDate; to?: LocalDate }):
  Promise<Result<Page<AlertView>>> {
  const visible = visibleAlertsCondition(ctx.actor);
  if (visible === 'none') return err('FORBIDDEN');
  const parsed = listSchema.safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const f = parsed.data;
  const limit = f.limit ?? PAGE_DEFAULT_LIMIT;
  const after = decodeCursor(f.cursor);
  const tz = (await getSettings()).timezone;
  return withTx(async (tx) => {
    const rows = await selectViews(tx).where(and(
      visible ?? undefined,
      f.status?.length ? inArray(alerts.status, f.status) : undefined,
      f.type?.length ? inArray(alerts.type, f.type) : undefined,
      f.locationId ? eq(alerts.locationId, f.locationId) : undefined,
      f.from ? sql`${alerts.createdAt} >= ((${f.from}::date)::timestamp at time zone ${tz})` : undefined,
      f.to ? sql`${alerts.createdAt} < ((${f.to}::date + 1)::timestamp at time zone ${tz})` : undefined,
      after ? or(gt(alerts.createdAt, after.at), and(eq(alerts.createdAt, after.at), gt(alerts.id, after.id))) : undefined,
    )).orderBy(asc(alerts.createdAt), asc(alerts.id)).limit(limit + 1);
    const items = await toViews(tx, ctx, rows.slice(0, limit));
    const last = rows[limit - 1];
    return ok({ items, nextCursor: rows.length > limit && last ? encodeCursor(last.a.createdAt, last.a.id) : null });
  });
}

/** Учредитель — любая; ответственный — своя; роль из audience — в своей области (кнопки — только решающим); остальным FORBIDDEN. */
export async function getAlert(ctx: Ctx, input: { alertId: Id }): Promise<Result<AlertView>> {
  const parsed = z.object({ alertId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const view = await viewById(tx, ctx, parsed.data.alertId);
    if (!view) return err('NOT_FOUND');
    const [row] = await tx.select().from(alerts).where(eq(alerts.id, parsed.data.alertId));
    if (!row || !canSeeAlert(ctx.actor, row)) return err('FORBIDDEN');
    return ok(view);
  });
}

/** Тревоги, где я ответственный и они не решены: сначала «ждут объяснения», потом старые сверху (история 44). */
export async function listMyExplanationRequests(ctx: Ctx): Promise<Result<AlertView[]>> {
  return withTx(async (tx) => {
    const rows = await selectViews(tx).where(and(eq(alerts.responsibleUserId, ctx.actor.userId), inArray(alerts.status, ACTIVE)))
      .orderBy(desc(sql`${alerts.status} = 'waiting_explanation'`), asc(alerts.createdAt));
    return ok(await toViews(tx, ctx, rows));
  });
}
