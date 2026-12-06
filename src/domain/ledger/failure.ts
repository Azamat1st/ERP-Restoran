// Отказ внутренней функции домена (правило 3: внутренние функции возвращают данные, а не Result).
// Бросается внутри транзакции — она откатывается, — и команда превращает его в Result через catchFailure.
import type { DomainError, ErrorCode, Result } from '@/domain/platform/types';
import { ERROR_MESSAGE_KEYS } from '@/domain/platform/result';

export class DomainFailure extends Error {
  constructor(readonly error: DomainError) {
    super(`${error.code}: ${error.messageKey}`);
    this.name = 'DomainFailure';
  }
}

export function fail(code: ErrorCode, messageKey: string = ERROR_MESSAGE_KEYS[code], meta?: Record<string, unknown>): never {
  throw new DomainFailure({ code, messageKey, ...(meta ? { meta } : {}) });
}

/**
 * Отказ домена — и из другой копии модуля: Next даёт instrumentation и обработчикам запросов разные копии, а обработчик
 * тревоги из реестра на globalThis бросает DomainFailure своей копии — instanceof его не узнал бы, и отказ стал бы поломкой.
 */
function isDomainFailure(error: unknown): error is DomainFailure {
  if (error instanceof DomainFailure) return true;
  if (!(error instanceof Error) || error.name !== 'DomainFailure') return false;
  const e = (error as { error?: unknown }).error;
  return typeof e === 'object' && e !== null && typeof (e as DomainError).code === 'string' && typeof (e as DomainError).messageKey === 'string';
}

/** Выполняет fn; DomainFailure становится Result с ошибкой, остальные исключения (поломки) уходят дальше. */
export async function catchFailure<T>(fn: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await fn();
  } catch (error) {
    if (isDomainFailure(error)) return { ok: false, error: error.error };
    throw error;
  }
}
