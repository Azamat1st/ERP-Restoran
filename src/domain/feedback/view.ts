// Чтение предложений в SuggestionView: автор (сотрудник или работник), кто записал, кто менял статус.
import { desc, eq, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { locations, suggestions, users, workers } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { Role } from '@/domain/platform/types';
import type { SuggestionView } from './types';

const author = alias(users, 'author');
const recorder = alias(users, 'recorder');
const changer = alias(users, 'changer');

/** Предложения с именами; порядок задаёт вызывающий (orderBy) — по умолчанию новые по времени сверху. */
export function selectViews(tx: Tx, where: SQL | undefined, orderBy: SQL[] = [desc(suggestions.createdAt), desc(suggestions.id)]) {
  return tx.select({ s: suggestions, authorName: author.fullName, authorRole: author.role, workerName: workers.fullName,
    recorderName: recorder.fullName, changerName: changer.fullName, locationName: locations.name })
    .from(suggestions)
    .leftJoin(author, eq(author.id, suggestions.authorUserId))
    .leftJoin(workers, eq(workers.id, suggestions.authorWorkerId))
    .innerJoin(recorder, eq(recorder.id, suggestions.recordedByUserId))
    .leftJoin(changer, eq(changer.id, suggestions.statusChangedBy))
    .leftJoin(locations, eq(locations.id, suggestions.locationId))
    .where(where).orderBy(...orderBy);
}

type ViewRow = Awaited<ReturnType<typeof selectViews>>[number];

export function toView(r: ViewRow): SuggestionView {
  const { s } = r;
  const base = { id: s.id, text: s.text, photoFileId: s.photoFileId, screen: s.screen, status: s.status, reply: s.reply,
    createdAt: s.createdAt.toISOString(), statusChangedAt: s.statusChangedAt?.toISOString() ?? null, statusChangedBy: r.changerName ?? null };
  if (s.authorWorkerId) {
    return { ...base, author: { kind: 'worker', workerId: s.authorWorkerId, name: r.workerName ?? '', locationName: r.locationName ?? '',
      recordedBy: { userId: s.recordedByUserId, name: r.recorderName } } };
  }
  // Роль — записанная в момент отправки, а не текущая роль учётки.
  return { ...base, author: { kind: 'user', userId: s.authorUserId ?? s.recordedByUserId, name: r.authorName ?? '',
    role: (s.role ?? r.authorRole) as Role, locationName: r.locationName ?? null } };
}

/** Свои и записанные мной от работников. */
export const mineWhere = (userId: string) => or(eq(suggestions.authorUserId, userId), eq(suggestions.recordedByUserId, userId));
