import type { ZodError } from 'zod';
import type { ErrorCode, Result } from './types';

/** Ключ перевода по умолчанию для каждого кода ошибки (namespace `errors`). */
export const ERROR_MESSAGE_KEYS: Record<ErrorCode, string> = {
  VALIDATION: 'errors.validation',
  FORBIDDEN: 'errors.forbidden',
  NOT_FOUND: 'errors.notFound',
  CONFLICT: 'errors.conflict',
  RATE_LIMITED: 'errors.rateLimited',
  UNAUTHENTICATED: 'errors.unauthenticated',
  PIN_INVALID: 'errors.pinInvalid',
  SETUP_REQUIRED: 'errors.setupRequired',
  SETUP_DONE: 'errors.setupDone',
};

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function err(
  code: ErrorCode,
  messageKey: string = ERROR_MESSAGE_KEYS[code],
  extra?: { fields?: Record<string, string>; meta?: Record<string, unknown> },
): Result<never> {
  return { ok: false, error: { code, messageKey, ...(extra?.fields ? { fields: extra.fields } : {}), ...(extra?.meta ? { meta: extra.meta } : {}) } };
}

/**
 * Ошибка zod → VALIDATION с полями. Сообщение проблемы, начинающееся с 'errors.', считается ключом перевода;
 * иначе поле получает 'errors.field.invalid'.
 */
export function validationError(error: ZodError): Result<never> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.map(String).join('.') || '_';
    if (fields[field]) continue;
    fields[field] = issue.message.startsWith('errors.') ? issue.message : 'errors.field.invalid';
  }
  return err('VALIDATION', ERROR_MESSAGE_KEYS.VALIDATION, { fields });
}
