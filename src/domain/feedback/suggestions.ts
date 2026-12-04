// Команды feedback (§13 «Adminga jo'natish», «Предложение от работника», A01).
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { suggestions } from '@/db/schema';
import { notify } from '@/domain/alerts';
import { readPhoto } from '@/domain/files';
import { can, verifyWorkerPin } from '@/domain/identity';
import { idempotentId, uniqueViolation } from '@/domain/identity/idempotency';
import { err, ok, recordEntityEvent, validationError, withTx } from '@/domain/platform';
import { PAGE_DEFAULT_LIMIT, PAGE_MAX_LIMIT, type Ctx, type Id, type Page, type PageReq, type Result } from '@/domain/platform/types';
import { SUGGESTION_REPLY_MAX, SUGGESTION_STATUSES, SUGGESTION_TEXT_MAX, SUGGESTION_WORKER_RECORDER_ROLES, type SubmitSuggestionInput, type SuggestionStatus, type SuggestionView } from './types';
import { mineWhere, selectViews, toView } from './view';

const forbidden = () => err('FORBIDDEN');
const KEY_MAX = 100;
const SCREEN_MAX = 300;

const submitSchema = z.object({
  idempotencyKey: z.string().min(1).max(KEY_MAX),
  text: z.string().trim().min(1, 'errors.field.required').max(SUGGESTION_TEXT_MAX),
  photoFileId: z.uuid().nullable(),
  screen: z.string().trim().min(1).max(SCREEN_MAX),
  from: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('self') }),
    z.object({ kind: z.literal('worker'), workerId: z.uuid(), pin: z.string().max(12) }),
  ]),
  clientCreatedAt: z.iso.datetime({ offset: true }),
});

/** Фото предложения прикладывает тот, кто может его открыть, — иначе через предложение открылся бы чужой файл. */
async function photoAllowed(ctx: Ctx, fileId: Id | null): Promise<boolean> {
  if (!fileId) return true;
  const photo = await readPhoto(ctx, { fileId });
  if (!photo.ok) return false;
  await photo.data.stream.cancel();
  return true;
}

export async function submitSuggestion(ctx: Ctx, input: SubmitSuggestionInput): Promise<Result<{ id: Id }>> {
  if (ctx.actor.role === 'admin' || !can(ctx.actor, 'feedback.submit')) return forbidden();
  const parsed = submitSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  const fromWorker = data.from.kind === 'worker' ? data.from : null;
  if (fromWorker && (!SUGGESTION_WORKER_RECORDER_ROLES.includes(ctx.actor.role) || !ctx.actingLocationId)) return forbidden();
  const id = idempotentId('suggestion', ctx.actor.userId, data.idempotencyKey);
  const replay = { ok: true as const, data: { id }, replayed: true };
  if (!(await photoAllowed(ctx, data.photoFileId))) return forbidden();
  try {
    return await withTx(async (tx) => {
      if ((await tx.select({ id: suggestions.id }).from(suggestions).where(eq(suggestions.id, id))).length > 0) return replay;
      let workerId: Id | null = null;
      if (fromWorker) {
        const pin = await verifyWorkerPin(tx, ctx, { workerId: fromWorker.workerId, pin: fromWorker.pin, locationId: ctx.actingLocationId as Id });
        if (!pin.ok) return pin;   // Result, а не исключение: запись о неудачной попытке должна остаться
        workerId = pin.data.workerId;
      }
      await tx.insert(suggestions).values({ id, authorUserId: workerId ? null : ctx.actor.userId, authorWorkerId: workerId,
        recordedByUserId: ctx.actor.userId, text: data.text, photoFileId: data.photoFileId, screen: data.screen,
        role: workerId ? null : ctx.actor.role, locationId: ctx.actingLocationId, status: 'new', createdAt: ctx.now,
        clientCreatedAt: new Date(data.clientCreatedAt), idempotencyKey: `${ctx.actor.userId}:${data.idempotencyKey}` });
      await recordEntityEvent(tx, ctx, { entity: 'suggestion', entityId: id, kind: 'created', toStatus: 'new', workerId });
      await notify(tx, { to: { roles: ['admin'] }, kind: 'suggestion_new', payload: { suggestionId: id }, at: ctx.now });
      return ok({ id });
    });
  } catch (error) {
    if (uniqueViolation(error)) return replay;
    throw error;
  }
}

/** «Мои предложения»: свои и записанные мной от работников, новые сверху. У админа этого экрана нет. */
export async function listMySuggestions(ctx: Ctx): Promise<Result<SuggestionView[]>> {
  if (ctx.actor.role === 'admin' || !can(ctx.actor, 'feedback.submit')) return forbidden();
  return withTx(async (tx) => ok((await selectViews(tx, mineWhere(ctx.actor.userId))).map(toView)));
}

const statusSchema = z.enum(SUGGESTION_STATUSES);
const listSchema = z.object({ cursor: z.string().max(300).nullish(), limit: z.number().int().min(1).max(PAGE_MAX_LIMIT).optional(),
  status: z.array(statusSchema).max(SUGGESTION_STATUSES.length).optional() });
/** «Новые» сверху, внутри — по времени, новые первыми. */
const rank = sql<number>`(CASE WHEN ${suggestions.status} = 'new' THEN 0 ELSE 1 END)`;
type Cursor = { r: number; at: string; id: Id };

const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');
function decodeCursor(cursor: string | null | undefined): Cursor | null {
  if (!cursor) return null;
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Cursor;
    return typeof c.r === 'number' && typeof c.at === 'string' && typeof c.id === 'string' && !Number.isNaN(Date.parse(c.at)) ? c : null;
  } catch {
    return null;   // испорченный курсор: вызывающий отвечает VALIDATION
  }
}

const afterCursor = (c: Cursor) => sql`(${rank} > ${c.r} OR (${rank} = ${c.r} AND (${suggestions.createdAt} < ${c.at}
  OR (${suggestions.createdAt} = ${c.at} AND ${suggestions.id} < ${c.id}))))`;

/** Все предложения — админам: карточки, «новые» сверху, фильтр по статусу, по 50 с курсором. */
export async function listSuggestions(ctx: Ctx, input: PageReq & { status?: SuggestionStatus[] }): Promise<Result<Page<SuggestionView>>> {
  if (ctx.actor.role !== 'admin' || !can(ctx.actor, 'feedback.manage')) return forbidden();
  const parsed = listSchema.safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const { status, cursor } = parsed.data;
  const limit = parsed.data.limit ?? PAGE_DEFAULT_LIMIT;
  const after = decodeCursor(cursor);
  if (cursor && !after) return err('VALIDATION');
  return withTx(async (tx) => {
    const where = and(status?.length ? inArray(suggestions.status, status) : undefined, after ? afterCursor(after) : undefined);
    const rows = await selectViews(tx, where, [asc(rank), desc(suggestions.createdAt), desc(suggestions.id)]).limit(limit + 1);
    const items = rows.slice(0, limit).map(toView);
    const last = rows[limit - 1];
    const nextCursor = rows.length > limit && last
      ? encodeCursor({ r: last.s.status === 'new' ? 0 : 1, at: last.s.createdAt.toISOString(), id: last.s.id }) : null;
    return ok({ items, nextCursor });
  });
}

const statusInputSchema = z.object({ id: z.uuid(), status: statusSchema,
  reply: z.string().trim().max(SUGGESTION_REPLY_MAX).nullish() });

/** Статус «новое / принято / отклонено» и короткий ответ (A01); автору (у работника — записавшему) — уведомление. */
export async function setSuggestionStatus(ctx: Ctx, input: { id: Id; status: SuggestionStatus; reply?: string | null }): Promise<Result<void>> {
  if (ctx.actor.role !== 'admin' || !can(ctx.actor, 'feedback.manage')) return forbidden();
  const parsed = statusInputSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { id, status } = parsed.data;
  return withTx(async (tx) => {
    const [row] = await tx.select().from(suggestions).where(eq(suggestions.id, id)).for('update');
    if (!row) return err('NOT_FOUND');
    const reply = parsed.data.reply === undefined ? row.reply : parsed.data.reply || null;
    if (row.status === status && row.reply === reply) return ok(undefined);
    await tx.update(suggestions).set({ status, reply, statusChangedBy: ctx.actor.userId, statusChangedAt: ctx.now }).where(eq(suggestions.id, id));
    await recordEntityEvent(tx, ctx, { entity: 'suggestion', entityId: id, kind: 'status_changed', fromStatus: row.status, toStatus: status,
      workerId: row.authorWorkerId, data: { reply } });
    await notify(tx, { to: { userIds: [row.recordedByUserId] }, kind: 'suggestion_status', payload: { suggestionId: id, status }, at: ctx.now });
    return ok(undefined);
  });
}
