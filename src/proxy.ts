import { type NextRequest, NextResponse } from 'next/server';
import { config as appConfig } from '@/domain/platform/config';
import { err } from '@/domain/platform/result';

// Промежуточный слой Next (в Next 16 — proxy, бывший middleware): только cookie `did` и проверка Origin; в базу не ходит (§5).
export const DEVICE_COOKIE = 'did';
const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isForeignOrigin(request: NextRequest): boolean {
  if (SAFE_METHODS.has(request.method) || !request.nextUrl.pathname.startsWith('/api/')) return false;
  if (!request.headers.has('cookie')) return false;
  return request.headers.get('origin') !== new URL(appConfig.appUrl).origin;
}

export function proxy(request: NextRequest): NextResponse {
  if (isForeignOrigin(request)) {
    return NextResponse.json(err('FORBIDDEN', 'errors.forbidden', { meta: { reason: 'origin' } }), { status: 403 });
  }
  if (request.cookies.has(DEVICE_COOKIE)) return NextResponse.next();

  const deviceId = crypto.randomUUID();
  request.cookies.set(DEVICE_COOKIE, deviceId); // сервер видит did уже в этом запросе
  const response = NextResponse.next({ request: { headers: request.headers } });
  response.cookies.set(DEVICE_COOKIE, deviceId, {
    httpOnly: true, sameSite: 'lax', secure: appConfig.cookieSecure, maxAge: DEVICE_COOKIE_MAX_AGE, path: '/',
  });
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icons/|manifest.webmanifest).*)'],
};
