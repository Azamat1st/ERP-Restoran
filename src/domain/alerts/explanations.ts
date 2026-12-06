// Ответы ответственного на «Спросить» (событие explained) — для показа вне карточки тревоги, например в заявке (R27, решение 4 части C).
import { and, asc, eq } from 'drizzle-orm';
import { alertEvents, alerts, users } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { IsoDateTime } from '@/domain/platform/types';

export type AlertExplanation = { authorName: string; text: string; at: IsoDateTime };

/** Внутренняя (без прав: показывает тот, кто уже проверил доступ к своей сущности): ответы по тревоге с ключом, по времени. */
export async function explanationsByKey(tx: Tx, dedupeKey: string): Promise<AlertExplanation[]> {
  const rows = await tx.select({ authorName: users.fullName, text: alertEvents.text, at: alertEvents.at }).from(alertEvents)
    .innerJoin(alerts, eq(alerts.id, alertEvents.alertId)).innerJoin(users, eq(users.id, alertEvents.actorUserId))
    .where(and(eq(alerts.dedupeKey, dedupeKey), eq(alertEvents.kind, 'explained'))).orderBy(asc(alertEvents.at), asc(alertEvents.id));
  return rows.flatMap((r) => (r.text ? [{ authorName: r.authorName, text: r.text, at: r.at.toISOString() }] : []));
}
