import 'server-only';
import { cookies, headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { listLocations } from '@/domain/catalog';
import { buildCtx, getSession, isSetupDone, type DeviceInfo } from '@/domain/identity';
import { clock, config, err, ok } from '@/domain/platform';
import type { Ctx, Locale, Result, Role } from '@/domain/platform/types';
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE } from '@/i18n/locale';
import type { Viewer } from '@/ui/kit/viewer';
import { clientIp } from './request';

// Сессия в веб-слое (§5): cookie sid (HttpOnly, SameSite=Lax, Secure по COOKIE_SECURE, 30 дней), выбор «Работать за точку» — cookie act_as.
export const SESSION_COOKIE = 'sid';
export const ACT_AS_COOKIE = 'act_as';
export const ACT_AS_PURCHASER = 'purchaser';
const SESSION_COOKIE_MAX_AGE = 30 * 24 * 3600;
const DEVICE_COOKIE = 'did';

const baseCookie = () => ({ httpOnly: true, sameSite: 'lax' as const, secure: config.cookieSecure, path: '/' });

/** Состояние запроса: настроена ли система, кто вошёл, что выбрано в «Работать за точку». */
export const getSessionState = cache(async () => {
  const jar = await cookies();
  const setupDone = await isSetupDone();
  const token = jar.get(SESSION_COOKIE)?.value ?? '';
  const session = setupDone && token ? await getSession(token, clock.now()) : null;
  const actAs = session?.actor.role === 'admin' ? (jar.get(ACT_AS_COOKIE)?.value ?? null) : null;
  return { setupDone, session, actAs };
});

/** Ctx команды для вошедшего (без временного пароля); у админа — точка из act_as, проверенная сервером. */
export const currentCtx = cache(async (): Promise<Ctx | null> => {
  const { session, actAs } = await getSessionState();
  if (!session || session.mustChangePassword) return null;
  return buildCtx(session.actor, clock.now(), actAs && actAs !== ACT_AS_PURCHASER ? actAs : null);
});

/** Ctx админа для экранов /a; null — не вошёл или не админ (экран покажет layout /a). */
export async function adminCtx(): Promise<Ctx | null> {
  const ctx = await currentCtx();
  return ctx?.actor.role === 'admin' ? ctx : null;
}

/** Для server actions: нет сессии → UNAUTHENTICATED. Заодно продлевает cookie sid (сессия живёт от активности). */
export async function actionCtx(): Promise<Result<Ctx>> {
  const ctx = await currentCtx();
  if (!ctx) return err('UNAUTHENTICATED');
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) jar.set(SESSION_COOKIE, token, { ...baseCookie(), maxAge: SESSION_COOKIE_MAX_AGE });
  return ok(ctx);
}

/** Главная роли (§13): админ и гл. бухгалтер — /a, закупщик — /p, бух. по ИП — /ip, менеджер кассы — /cash, остальные — /l. */
export function homeFor(role: Role): string {
  if (role === 'admin' || role === 'chief_accountant') return '/a';
  if (role === 'ip_accountant') return '/ip';
  if (role === 'cash_manager') return '/cash';
  return role === 'purchaser' ? '/p' : '/l';
}


export async function getViewer(): Promise<Viewer | null> {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { actAs } = await getSessionState();
  let actingLocation: Viewer['actingLocation'] = null;
  if (actAs === ACT_AS_PURCHASER) {
    actingLocation = { id: ACT_AS_PURCHASER, name: (await getTranslations('identity'))('actAs.purchaser') };
  } else if (ctx.actingLocationId) {
    const locs = await listLocations(ctx, { activeOnly: true });
    const loc = locs.ok ? locs.data.find((l) => l.id === ctx.actingLocationId) : undefined;
    actingLocation = loc ? { id: loc.id, name: loc.name } : null;
  }
  const { actor } = ctx;
  return { userId: actor.userId, fullName: actor.fullName, role: actor.role, locationId: actor.locationId, actingLocation };
}

export async function readDevice(): Promise<DeviceInfo> {
  const [jar, h] = await Promise.all([cookies(), headers()]);
  return { deviceId: jar.get(DEVICE_COOKIE)?.value ?? null, userAgent: h.get('user-agent'), ip: clientIp(h) };
}

export async function setSessionCookies(token: string, locale: Locale): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { ...baseCookie(), maxAge: SESSION_COOKIE_MAX_AGE });
  jar.set(LOCALE_COOKIE, locale, { path: '/', maxAge: LOCALE_COOKIE_MAX_AGE, sameSite: 'lax', secure: config.cookieSecure });
}

export async function setLocaleCookieValue(locale: Locale): Promise<void> {
  (await cookies()).set(LOCALE_COOKIE, locale, { path: '/', maxAge: LOCALE_COOKIE_MAX_AGE, sameSite: 'lax', secure: config.cookieSecure });
}

export async function setActAsCookie(value: string | null): Promise<void> {
  const jar = await cookies();
  if (value) jar.set(ACT_AS_COOKIE, value, { ...baseCookie() });
  else jar.delete(ACT_AS_COOKIE);
}

export async function clearSessionCookies(): Promise<string | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value ?? null;
  jar.delete(SESSION_COOKIE);
  jar.delete(ACT_AS_COOKIE);
  return token;
}
