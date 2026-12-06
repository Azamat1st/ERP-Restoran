// Отметки экскурсий (U.3.6): только свои, по жетону сотрудника; сервер, потому что телефоны общие. Таблица не журнальная.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { TOUR_OUTCOMES, userTours } from '@/db/schema';
import { ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';

/** `ws:<вид пространства>`, `sec:<id раздела>`, `sec:auto` — короткий ключ из латиницы, цифр и `_ . : -`. */
const TOUR_KEY = /^(ws|sec):[a-z0-9_.-]{1,60}$/;

const markSchema = z.object({
  tourKey: z.string().regex(TOUR_KEY, 'errors.field.invalid'),
  version: z.number().int().min(1, 'errors.field.invalid'),
  outcome: z.enum(TOUR_OUTCOMES, 'errors.field.invalid'),
});

export type MarkTourInput = z.input<typeof markSchema>;

/** Что я уже видел: ключ экскурсии → версия, на которой смотрел. */
export async function listSeenTours(ctx: Ctx): Promise<Result<Record<string, number>>> {
  const rows = await getDb().select({ tourKey: userTours.tourKey, version: userTours.version }).from(userTours)
    .where(eq(userTours.userId, ctx.actor.userId));
  return ok(Object.fromEntries(rows.map((r) => [r.tourKey, r.version])));
}

/** Отметить экскурсию просмотренной или пропущенной; повтор безопасен (upsert по сотруднику и ключу). */
export async function markTourSeen(ctx: Ctx, input: MarkTourInput): Promise<Result<{ tourKey: string }>> {
  const parsed = markSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { tourKey, version, outcome } = parsed.data;
  return withTx(async (tx) => {
    await tx.insert(userTours).values({ userId: ctx.actor.userId, tourKey, version, outcome, at: ctx.now })
      .onConflictDoUpdate({ target: [userTours.userId, userTours.tourKey], set: { version, outcome, at: ctx.now } });
    return ok({ tourKey });
  });
}

/** «Пройти знакомство заново»: стирает свои отметки, и главная, и разделы показываются снова. */
export async function resetTours(ctx: Ctx): Promise<Result<{ removed: number }>> {
  return withTx(async (tx) => {
    const removed = await tx.delete(userTours).where(eq(userTours.userId, ctx.actor.userId)).returning({ k: userTours.tourKey });
    return ok({ removed: removed.length });
  });
}
