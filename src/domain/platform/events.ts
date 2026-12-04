import { entityEvents } from '@/db/schema';
import type { Tx } from './db';
import type { Ctx, EventEntity, Id, SysCtx } from './types';

export type EntityEventInput = {
  entity: EventEntity;
  entityId: Id;
  kind: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  reason?: string | null;
  workerId?: Id | null;
  data?: object;
};

/**
 * D02: единственный способ записать событие рабочей сущности (заявка, задача, расхождение, предложение,
 * черновик инвентаризации). Время — ctx.now; автор — пользователь ctx, у фоновой проверки (SysCtx) — null.
 */
export async function recordEntityEvent(tx: Tx, ctx: Ctx | SysCtx, ev: EntityEventInput): Promise<void> {
  await tx.insert(entityEvents).values({
    entity: ev.entity,
    entityId: ev.entityId,
    at: ctx.now,
    actorUserId: 'actor' in ctx ? ctx.actor.userId : null,
    workerId: ev.workerId ?? null,
    kind: ev.kind,
    fromStatus: ev.fromStatus ?? null,
    toStatus: ev.toStatus ?? null,
    reason: ev.reason ?? null,
    data: ev.data ?? null,
  });
}
