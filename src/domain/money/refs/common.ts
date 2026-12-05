// Общий каркас команд справочников денег: id из ключа идемпотентности, повтор, ошибки уникальности.
import { z } from 'zod';
import { fieldError, idempotencyKeySchema, uuid } from '@/domain/catalog/common';
import { idempotentId, uniqueViolation } from '@/domain/identity/idempotency';
import { err, ok, withTx, type Tx } from '@/domain/platform';
import type { Id, Result } from '@/domain/platform/types';

export { fieldError, idempotencyKeySchema, uuid };
export const OPTIONAL_UUID = z.uuid('errors.field.invalid').nullish().transform((v) => v ?? null);
export const LOCAL_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid');
export const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'errors.field.invalid');
export const KOPECKS = z.number('errors.field.invalid').int('errors.field.invalid').min(0, 'errors.field.invalid').max(Number.MAX_SAFE_INTEGER);
export const text = (max: number) => z.string().trim().min(1, 'errors.field.required').max(max, 'errors.field.invalid');
export const optText = (max: number) =>
  z.string().trim().max(max, 'errors.field.invalid').nullish().transform((v) => (v ? v : null));

export type SaveSpec = {
  /** Имя сущности для вывода id из ключа. */
  entity: string;
  idempotencyKey: string;
  /** Есть id — правка; нет — создание (повтор того же ключа даёт ту же запись). */
  id?: Id;
  exists(tx: Tx, id: Id): Promise<boolean>;
  insert(tx: Tx, id: Id): Promise<Result<void> | void>;
  update(tx: Tx, id: Id): Promise<Result<void> | void>;
  /** Ограничение уникальности → поле формы. */
  uniqueFields?: Record<string, string>;
};

/** Создание, правка и повтор в одной транзакции; нарушение уникальности — ошибка поля, а не 500. */
export async function saveRef(spec: SaveSpec, authorUserId: Id): Promise<Result<{ id: Id }>> {
  const derivedId = idempotentId(spec.entity, authorUserId, spec.idempotencyKey);
  try {
    return await withTx(async (tx) => {
      if (spec.id) {
        if (!(await spec.exists(tx, spec.id))) return err('NOT_FOUND');
        const failed = await spec.update(tx, spec.id);
        return failed && !failed.ok ? failed : ok({ id: spec.id });
      }
      if (await spec.exists(tx, derivedId)) return { ok: true as const, data: { id: derivedId }, replayed: true };
      const failed = await spec.insert(tx, derivedId);
      return failed && !failed.ok ? failed : ok({ id: derivedId });
    });
  } catch (error) {
    const unique = uniqueViolation(error);
    if (!unique) throw error;
    if (unique.constraint.endsWith('_pkey')) return { ok: true as const, data: { id: derivedId }, replayed: true };
    const field = spec.uniqueFields?.[unique.constraint] ?? 'name';
    return fieldError(field, `money.refs.err.${field}Taken`);
  }
}

/** Ссылка на запись, которая должна существовать и быть активной. */
export async function requireActive(tx: Tx, exists: Promise<{ isActive: boolean }[]>, field: string): Promise<Result<never> | null> {
  const [row] = await exists;
  return row?.isActive ? null : fieldError(field, 'money.refs.err.refMissing');
}
