// Тревога `closed_period_edit` (M-65): любая просьба о правке закрытого периода и любое решение по ней. Владелец — этот модуль;
// ядро денег зовёт две функции отсюда из `requestClosedEdit` / `decideClosedEdit` и больше ничего не знает о тревоге.
import { eq } from 'drizzle-orm';
import { documents, locations } from '@/db/schema';
import { autoClose, raise } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';

export const closedEditAlertKey = (kind: string, requestId: Id): string => `closed_period_edit:${kind}:${requestId}:1`;

type RaiseArgs = { requestId: Id; kind: string; scopeKey: string; periodKey: string; reason: string; selfApproved: boolean;
  /** Месяц товара: просьба по документу — карточка тревоги ведёт на него, «где» — точка документа. */
  documentId?: Id | null; locationId?: Id | null };

/** Просьба принята: учредители получают тревогу. Учредитель правит сам — тревога только сообщает («Принято»). */
export async function raiseClosedPeriodEdit(tx: Tx, ctx: Ctx, a: RaiseArgs): Promise<void> {
  const placeId = a.kind === 'day' ? a.scopeKey : (a.locationId ?? null);
  const [place] = placeId ? await tx.select({ name: locations.name }).from(locations).where(eq(locations.id, placeId)) : [];
  const [doc] = a.documentId ? await tx.select({ type: documents.type, number: documents.number }).from(documents).where(eq(documents.id, a.documentId)) : [];
  await raise(tx, { type: 'closed_period_edit', dedupeKey: closedEditAlertKey(a.kind, a.requestId), at: ctx.now, locationId: placeId,
    documentId: a.documentId ?? null, responsibleUserId: ctx.actor.userId,
    data: { requestId: a.requestId, kind: a.kind, scope: place?.name ?? a.scopeKey, period: a.periodKey, reason: a.reason, selfApproved: a.selfApproved,
      ...(doc ? { docType: doc.type, docNumber: doc.number } : {}) } });
}

/** Решение принято (кнопкой тревоги или напрямую): тревога по просьбе закрывается, чтобы не висеть у второго учредителя. */
export async function closeClosedPeriodEditAlert(tx: Tx, ctx: Ctx, a: { requestId: Id; kind: string; decision: 'approved' | 'rejected' }): Promise<void> {
  await autoClose(tx, { dedupeKey: closedEditAlertKey(a.kind, a.requestId), reasonKey: a.decision === 'approved' ? 'founders.alert.closedEditAllowed' : 'founders.alert.closedEditDenied', at: ctx.now });
}
