// Правила полей учёток (§5). Схемы zod — безопасно для браузера (формы показывают те же ошибки).
import { z } from 'zod';
import { LOCALES } from '@/domain/platform/types';

export const LOGIN_PATTERN = /^[a-z0-9._-]{3,32}$/;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const PIN_PATTERN = /^\d{4,6}$/;
const NAME_MAX = 100;

export const loginSchema = z.string().trim().toLowerCase().regex(LOGIN_PATTERN, 'identity.login.format');
export const passwordSchema = z.string().min(PASSWORD_MIN, 'identity.password.length').max(PASSWORD_MAX, 'identity.password.length');
export const pinSchema = z.string().regex(PIN_PATTERN, 'identity.pin.format');
export const fullNameSchema = z.string().trim().min(1, 'errors.field.required').max(NAME_MAX, 'errors.field.invalid');
export const localeSchema = z.enum(LOCALES);

/** Пароль не равен логину (без учёта регистра). */
export function passwordEqualsLogin(password: string, login: string): boolean {
  return password.trim().toLowerCase() === login.trim().toLowerCase();
}
