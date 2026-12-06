import 'server-only';
import { cookies, headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { buildCtx, getSession, isSetupDone, listSeenTours, listWorkspaces,type DeviceInfo } from '@/domain/identity';
import { WORKSPACE_NETWORK, type WorkspaceOption } from '@/domain/identity/types';
import { navForCtx } from '@/ui/nav/server';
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
  return buildCtx(session.actor, clock.now(), actAs);
});

/** Ctx админа для экранов /a; null — не вошёл или не админ (экран покажет layout /a). */
export async function adminCtx(): Promise<Ctx | null> {
  const ctx = await currentCtx();
  return ctx?.actor.role === 'admin' ? ctx : null;
}

/** Экраны сети, открытые и главному бухгалтеру (разделы «Отчёты», «Склады», «Закупки», «Контроль» у него в меню): права решает `can()` в командах. */
export async function networkCtx(): Promise<Ctx | null> {
  const ctx = await currentCtx();
  return ctx && (ctx.actor.role === 'admin' || ctx.actor.role === 'chief_accountant') ? ctx : null;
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


type Translate = Awaited<ReturnType<typeof getTranslations>>;

/** Подпись и уточнение места: сеть и закупки — из словаря, точка — её название и вид. */
function placeLabels(t: Translate, option: WorkspaceOption, ctx: Ctx, restaurants: number): { label: string; detail: string | null } {
  switch (option.kind) {
    case 'network': return { label: t('nav.switcher.network'), detail: t('nav.switcher.networkDetail', { count: restaurants }) };
    case 'accounting': return { label: t('nav.switcher.accounting'), detail: t('nav.switcher.accountingDetail') };
    case 'ip_bank': return { label: t('nav.switcher.ipBank'), detail: t('nav.switcher.ipBankDetail', { count: ctx.actor.legalEntityIds?.length ?? 0 }) };
    case 'cash': return { label: t('nav.switcher.cash'), detail: t('nav.switcher.cashDetail', { count: ctx.actor.servedLocationIds?.length ?? 0 }) };
    case 'purchasing': return { label: t('nav.switcher.purchasing'), detail: t('nav.switcher.purchasingDetail') };
    default: return { label: option.name ?? t(`nav.switcher.${option.kind}`), detail: t(`nav.switcher.${option.kind}`) };
  }
}

export async function getViewer(): Promise<Viewer | null> {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { actAs } = await getSessionState();
  const t = await getTranslations();
  const options = await listWorkspaces(ctx);
  const restaurants = options.filter((o) => o.kind === 'restaurant').length;
  const places = options.map((o) => ({ value: o.value, kind: o.kind, ...placeLabels(t, o, ctx, restaurants) }));
  const current = ctx.workspace?.kind === 'location' ? options.find((o) => o.workspace.kind === 'location' && o.workspace.locationId === ctx.actingLocationId)
    : options.find((o) => o.kind === (ctx.workspace?.kind ?? 'network'));
  const place = current ?? options[0];
  const nav = navForCtx(ctx, place && ['restaurant', 'market', 'warehouse', 'cex'].includes(place.kind) ? (place.kind as 'restaurant') : null,
    place?.cexKind ?? null);
  let actingLocation: Viewer['actingLocation'] = null;
  if (actAs === ACT_AS_PURCHASER) {
    actingLocation = { id: ACT_AS_PURCHASER, name: t('identity.actAs.purchaser') };
  } else if (ctx.actingLocationId) {
    actingLocation = { id: ctx.actingLocationId, name: place?.name ?? '' };
  }
  const seen = await listSeenTours(ctx);
  const { actor } = ctx;
  const labels = place ? placeLabels(t, place, ctx, restaurants) : { label: '', detail: null };
  return {
    userId: actor.userId, fullName: actor.fullName, role: actor.role, locationId: actor.locationId, actingLocation,
    workspace: { kind: nav.kind, value: place?.value ?? WORKSPACE_NETWORK, ...labels, cexKind: nav.cexKind }, allowedNav: nav.allowed, places,
    seenTours: seen.ok ? seen.data : {},
  };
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
