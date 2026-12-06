// Тревога `closed_period_edit` (M-65): любая просьба о правке закрытого периода и любое решение по ней. Владелец — этот модуль;
// ядро денег зовёт две функции отсюда из `requestClosedEdit` / `decideClosedEdit` и больше ничего не знает о тревоге.
import { eq } from 'drizzle-orm';
import { locations } from '@/db/schema';
import { autoClose, raise } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';

export const closedEditAlertKey = (kind: string, requestId: Id): string => `closed_period_edit:${kind}:${requestId}:1`;

type RaiseArgs = { requestId: Id; kind: string; scopeKey: string; periodKey: string; reason: string; selfApproved: boolean };

/** Просьба принята: учредители получают тревогу. Учредитель правит сам — тревога только сообщает («Принято»). */
export async function raiseClosedPeriodEdit(tx: Tx, ctx: Ctx, a: RaiseArgs): Promise<void> {
  const isDay = a.kind === 'day';
  const [place] = isDay ? await tx.select({ name: locations.name }).from(locations).where(eq(locations.id, a.scopeKey)) : [];
  await raise(tx, { type: 'closed_period_edit', dedupeKey: closedEditAlertKey(a.kind, a.requestId), at: ctx.now, locationId: isDay ? a.scopeKey : null,
    responsibleUserId: ctx.actor.userId,
    data: { requestId: a.requestId, kind: a.kind, scope: place?.name ?? a.scopeKey, period: a.periodKey, reason: a.reason, selfApproved: a.selfApproved } });
}

/** Решение принято (кнопкой тревоги или напрямую): тревога по просьбе закрывается, чтобы не висеть у второго учредителя. */
export async function closeClosedPeriodEditAlert(tx: Tx, ctx: Ctx, a: { requestId: Id; kind: string; decision: 'approved' | 'rejected' }): Promise<void> {
  await autoClose(tx, { dedupeKey: closedEditAlertKey(a.kind, a.requestId), reasonKey: a.decision === 'approved' ? 'founders.alert.closedEditAllowed' : 'founders.alert.closedEditDenied', at: ctx.now });
}
