import { type NextRequest, NextResponse } from 'next/server';
import { getSession, isSetupDone } from '@/domain/identity';
import { clock } from '@/domain/platform';
import { homeFor, SESSION_COOKIE } from '@/ui/identity/server';

export const dynamic = 'force-dynamic';

/**
 * «/» ведёт на главную роли (§13); до настройки — на /setup, без сессии — на вход, с временным паролем — на /password.
 * Обработчик маршрута, а не страница: настоящий HTTP 307 вместо перехода на клиенте после потока HTML.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = (await isSetupDone()) ? await getSession(request.cookies.get(SESSION_COOKIE)?.value ?? '', clock.now()) : undefined;
  let target = '/setup';
  if (session === null) target = '/login';
  else if (session) target = session.mustChangePassword ? '/password' : homeFor(session.actor.role);
  const url = request.nextUrl.clone();
  url.pathname = target;
  url.search = '';
  return NextResponse.redirect(url, 307);
}
