import { asc, eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { userLocations } from '@/db/schema';
import { can } from './permissions';
import { err, ok } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';

/**
 * Выбранные точки менеджера кассы — ровно строки выбора, без правила «нет строк = все» (его применяет `servedLocationIdsOf`).
 * Нужна экрану «Доступы», чтобы показать, что отмечено; читает только тот, кто правит доступы.
 */
export async function listServedSelection(ctx: Ctx, input: { userId: Id }): Promise<Result<Id[]>> {
  if (!can(ctx.actor, 'users.manage')) return err('FORBIDDEN');
  const rows = await getDb().select({ id: userLocations.locationId }).from(userLocations)
    .where(eq(userLocations.userId, input.userId)).orderBy(asc(userLocations.locationId));
  return ok(rows.map((r) => r.id));
}
