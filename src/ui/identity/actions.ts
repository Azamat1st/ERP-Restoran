'use server';

import { redirect } from 'next/navigation';
import { listLocations } from '@/domain/catalog';
import { changeOwnPassword, listWorkspaces, login, logout, setOwnLocale, setupFirstRun, type SetupInput } from '@/domain/identity';
import { homeOf, WORKSPACE_NETWORK } from '@/domain/identity/types';
import { clock, config, err, ok } from '@/domain/platform';
import type { Locale } from '@/domain/platform/types';
import { guardAction } from '@/ui/kit/guard-action';
import {
  ACT_AS_PURCHASER, actionCtx, clearSessionCookies, homeFor, readDevice, setActAsCookie, setLocaleCookieValue, setSessionCookies,
} from './server';
import { safeNext } from './request';

/** Первая настройка: создать админа и точки и сразу войти. Токен остаётся в cookie, клиенту не уходит. */
export async function setupAction(input: Omit<SetupInput, 'device'>) {
  return guardAction('identity.setup', async () => {
    const result = await setupFirstRun({ ...input, device: await readDevice() });
    if (!result.ok) return result;
    await setSessionCookies(result.data.sessionToken, input.admin.locale);
    return ok({ redirectTo: '/a/directory/users' }); // первый шаг после настройки — завести сотрудников
  });
}

export async function loginAction(input: { login: string; password: string; next: string | null }) {
  return guardAction('identity.login', async () => {
    const result = await login({ login: input.login, password: input.password, device: await readDevice(), now: clock.now() });
    if (!result.ok) return result;
    await setSessionCookies(result.data.sessionToken, result.data.locale);
    const redirectTo = result.data.mustChangePassword ? '/password' : (safeNext(input.next, config.appUrl) ?? homeFor(result.data.role));
    return ok({ redirectTo });
  });
}

/** Смена пароля: и обязательная после временного (там Ctx ещё нет), и по желанию из профиля. */
export async function changePasswordAction(input: { currentPassword: string; newPassword: string }) {
  return guardAction('identity.changePassword', async () => {
    const { getSessionState } = await import('./server');
    const { session } = await getSessionState();
    if (!session) return err('UNAUTHENTICATED');
    return changeOwnPassword({ actor: session.actor, now: clock.now(), actingLocationId: session.actor.locationId }, input);
  });
}

export async function setLocaleAction(locale: Locale) {
  return guardAction('identity.setLocale', async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    const result = await setOwnLocale(ctx.data, { locale });
    if (result.ok) await setLocaleCookieValue(locale);
    return result;
  });
}

export async function logoutAction(): Promise<void> {
  const token = await clearSessionCookies();
  if (token) await logout(token);
  redirect('/login');
}

/** «Работать за точку»: сервер проверяет, что выбранная точка активна; выбор — в cookie act_as. */
export async function actAsAction(target: string) {
  return guardAction('identity.actAs', async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    if (ctx.data.actor.role !== 'admin') return err('FORBIDDEN');
    if (target === ACT_AS_PURCHASER) {
      await setActAsCookie(ACT_AS_PURCHASER);
      return ok({ redirectTo: '/p' });
    }
    const locs = await listLocations(ctx.data, { activeOnly: true });
    if (!locs.ok || !locs.data.some((l) => l.id === target)) return err('NOT_FOUND');
    await setActAsCookie(target);
    return ok({ redirectTo: '/l' });
  });
}

export async function stopActingAction(): Promise<void> {
  await setActAsCookie(null);
  redirect('/a');
}

/** Клиентский переход на адрес сети снимает «работу за точку» без перехода: человек остаётся на открытом экране сети (U.3.3). */
export async function leaveActingAction() {
  return guardAction('identity.leaveActing', async () => {
    await setActAsCookie(null);
    return ok({});
  });
}

/**
 * Переключатель места (U.3.3): значение проверяется по `listWorkspaces`, ставится cookie `act_as` (у сети — снимается) и человек
 * идёт на главную места. Сотруднику доступно только своё место: чужое — FORBIDDEN, cookie он не меняет.
 */
export async function chooseWorkspace(value: string) {
  return guardAction('identity.chooseWorkspace', async () => {
    const ctx = await actionCtx();
    if (!ctx.ok) return ctx;
    if (ctx.data.actor.role !== 'admin') return err('FORBIDDEN');
    const option = (await listWorkspaces(ctx.data)).find((o) => o.value === value);
    if (!option) return err('NOT_FOUND');
    await setActAsCookie(value === WORKSPACE_NETWORK ? null : value);
    return ok({ redirectTo: homeOf(option.workspace) });
  });
}
