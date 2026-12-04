'use server';

import { cookies } from 'next/headers';
import { config } from '@/domain/platform/config';
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, resolveLocale } from './locale';

/** Переключатель языка до входа (экран входа). После входа identity выставляет тот же cookie из профиля. */
export async function setLocaleCookie(locale: string): Promise<void> {
  (await cookies()).set(LOCALE_COOKIE, resolveLocale(locale), {
    path: '/', maxAge: LOCALE_COOKIE_MAX_AGE, sameSite: 'lax', secure: config.cookieSecure,
  });
}
