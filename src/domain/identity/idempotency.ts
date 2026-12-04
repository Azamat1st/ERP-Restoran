import { createHash } from 'node:crypto';
import type { Id } from '@/domain/platform/types';

/**
 * id новой записи из ключа идемпотентности: повтор той же отправки даёт тот же id, и вставка
 * упирается в первичный ключ вместо дубля. Формат — uuid версии 5 (из SHA-256 вместо SHA-1).
 */
export function idempotentId(entity: string, userId: Id, key: string): Id {
  const bytes = createHash('sha256').update(`${entity}:${userId}:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Нарушение уникальности Postgres (23505); у Drizzle исходная ошибка лежит в cause. */
export function uniqueViolation(error: unknown): { constraint: string } | null {
  const candidates = [error, (error as { cause?: unknown } | null)?.cause];
  for (const item of candidates) {
    const e = item as { code?: string; constraint?: string } | null;
    if (e?.code === '23505') return { constraint: e.constraint ?? '' };
  }
  return null;
}
