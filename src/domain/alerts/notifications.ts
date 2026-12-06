// Уведомления только внутри приложения (§11): колокольчик и список.
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { notifications, users } from '@/db/schema';
import { ok, validationError, withTx, type Tx } from '@/domain/platform';
import { PAGE_DEFAULT_LIMIT, PAGE_MAX_LIMIT, type Ctx, type Id, type Page, type PageReq, type Result, type Role } from '@/domain/platform/types';
import type { NotificationKind, NotificationView } from './types';

export const pageSchema = z.object({ cursor: z.string().max(200).nullish(), limit: z.number().int().min(1).max(PAGE_MAX_LIMIT).optional() });
export const encodeCursor = (at: Date, id: Id) => Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
export function decodeCursor(cursor: string | null | undefined): { at: Date; id: Id } | null {
  if (!cursor) return null;
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const date = new Date(at);
  return Number.isNaN(date.getTime()) || !id ? null : { at: date, id };
}

/** Внутренняя: уведомить людей, роли или точку (объединение); только активным учёткам. */
export async function notify(tx: Tx, args: { to: { userIds?: Id[]; roles?: Role[]; locationId?: Id }; kind: NotificationKind;
  payload: Record<string, unknown>; at: Date }): Promise<void> {
  const { userIds, roles, locationId } = args.to;
  const conditions = [userIds?.length ? inArray(users.id, userIds) : null, roles?.length ? inArray(users.role, roles) : null,
    locationId ? eq(users.locationId, locationId) : null].filter((c) => c !== null);
  if (conditions.length === 0) return;
  const recipients = await tx.select({ id: users.id }).from(users).where(and(eq(users.isActive, true), or(...conditions)));
  if (recipients.length === 0) return;
  await tx.insert(notifications).values(recipients.map((r) => ({ userId: r.id, kind: args.kind, payload: args.payload, createdAt: args.at })));
}

/** Пространство сети: только в нём адреса `/a/*` не сбрасывают выбранное место (`proxy` снимает `act_as` на `/a/*`). */
export const inNetworkWorkspace = (ctx: Ctx): boolean => (ctx.workspace?.kind ?? 'network') === 'network';

export function hrefFor(ctx: Ctx, kind: string, payload: Record<string, unknown>): string | null {
  if (typeof payload.documentId === 'string') return `/doc/${payload.documentId}`;
  if (typeof payload.alertId === 'string') {
    if (ctx.actor.role === 'admin' && inNetworkWorkspace(ctx)) return `/a/alerts#${payload.alertId}`;
    if (kind === 'explanation_requested') return ctx.actor.role === 'purchaser' ? '/p' : '/l';
  }
  if (kind === 'suggestion_new') return inNetworkWorkspace(ctx) ? '/a/suggestions' : null;
  if (kind === 'suggestion_status') return '/profile/suggestions';
  return null;
}

/** Свои уведомления, новые сверху, по 50 с курсором. */
export async function listNotifications(ctx: Ctx, input: PageReq): Promise<Result<Page<NotificationView>>> {
  const parsed = pageSchema.safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const limit = parsed.data.limit ?? PAGE_DEFAULT_LIMIT;
  const after = decodeCursor(parsed.data.cursor);
  return withTx(async (tx) => {
    const rows = await tx.select().from(notifications).where(and(eq(notifications.userId, ctx.actor.userId),
      after ? or(lt(notifications.createdAt, after.at), and(eq(notifications.createdAt, after.at), lt(notifications.id, after.id))) : undefined))
      .orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(limit + 1);
    const items = rows.slice(0, limit).map((n) => ({ id: n.id, kind: n.kind as NotificationKind, payload: n.payload, createdAt: n.createdAt.toISOString(),
      read: n.readAt !== null, href: hrefFor(ctx, n.kind, n.payload) }));
    const last = rows[limit - 1];
    return ok({ items, nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null });
  });
}

export async function markNotificationsRead(ctx: Ctx, input: { ids: Id[] | 'all' }): Promise<Result<void>> {
  const parsed = z.object({ ids: z.union([z.literal('all'), z.array(z.uuid()).max(PAGE_MAX_LIMIT)]) }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { ids } = parsed.data;
  await withTx((tx) => tx.update(notifications).set({ readAt: ctx.now }).where(and(eq(notifications.userId, ctx.actor.userId),
    isNull(notifications.readAt), ids === 'all' ? undefined : ids.length ? inArray(notifications.id, ids) : sql`false`)));
  return ok(undefined);
}
