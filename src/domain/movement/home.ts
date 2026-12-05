// Главная точки (§13): «Ждут приёмки» (таск 07), «Заявки на сборку», «Мои заявки», «Спросили: …», открытая инвентаризация.
import { and, eq } from 'drizzle-orm';
import { documents } from '@/db/schema';
import { listMyExplanationRequests } from '@/domain/alerts';
import { listAwaitingReceipt } from '@/domain/receiving';
import { err, ok, withTx } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import { activeWorkers, loadLocations } from './common';
import { listPointRequests, listToPick } from './requests';
import type { LocationHome } from './types';

export async function getLocationHome(ctx: Ctx): Promise<Result<LocationHome>> {
  const loc = ctx.actingLocationId;
  if (!loc || (ctx.actor.role !== 'admin' && ctx.actor.locationId !== loc)) return err('FORBIDDEN');
  const awaiting = await listAwaitingReceipt(ctx);
  if (!awaiting.ok) return awaiting;
  const asked = await listMyExplanationRequests(ctx);
  return withTx(async (tx) => {
    const location = (await loadLocations(tx, [loc])).get(loc);
    if (!location) return err('NOT_FOUND');
    const [inv] = await tx.select({ id: documents.id }).from(documents)
      .where(and(eq(documents.locationId, loc), eq(documents.type, 'inventory'), eq(documents.status, 'counting'))).limit(1);
    return ok({ location, awaiting: awaiting.data, toPick: await listToPick(tx, loc), myRequests: await listPointRequests(tx, loc),
      explanationsRequested: asked.ok ? asked.data : [], openInventoryId: inv?.id ?? null, workers: await activeWorkers(tx, loc) });
  });
}
