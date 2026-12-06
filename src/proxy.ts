import { type NextRequest, NextResponse } from 'next/server';
import { config as appConfig } from '@/domain/platform/config';
import { err } from '@/domain/platform/result';

// Промежуточный слой Next (в Next 16 — proxy, бывший middleware): только cookie `did` и проверка Origin; в базу не ходит (§5).
export const DEVICE_COOKIE = 'did';
const ACT_AS_COOKIE = 'act_as'; // то же имя, что в `ui/identity/server.ts`: proxy не тянет `server-only`
const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isForeignOrigin(request: NextRequest): boolean {
  if (SAFE_METHODS.has(request.method) || !request.nextUrl.pathname.startsWith('/api/')) return false;
  if (!request.headers.has('cookie')) return false;
  return request.headers.get('origin') !== new URL(appConfig.appUrl).origin;
}

/** Адрес сети: `/a` и всё под ним, кроме полноэкранного выбора места `/a/act-as`. */
const isNetworkPath = (pathname: string) => (pathname === '/a' || pathname.startsWith('/a/')) && pathname !== '/a/act-as' && !pathname.startsWith('/a/act-as/');

/**
 * Предзагрузка ссылки или клиентский переход, а не загрузка страницы. Next вырезает заголовки `rsc` и `next-router-prefetch` до proxy
 * (`strip FLIGHT_HEADERS` в web/adapter.js), поэтому прод их не видит; остаются `purpose`/`sec-purpose` и `Sec-Fetch-Dest: empty` —
 * так браузер помечает любой `fetch()`, в том числе RSC-предзагрузку боковой панели. Загрузка страницы — `document`.
 */
export function isPrefetchRequest(request: NextRequest): boolean {
  const { headers } = request;
  if (headers.has('next-router-prefetch') || headers.has('next-router-segment-prefetch')) return true;
  if (headers.get('purpose') === 'prefetch' || (headers.get('sec-purpose') ?? '').includes('prefetch')) return true;
  const dest = headers.get('sec-fetch-dest');
  if (dest !== null) return dest === 'empty';
  // Старый Safari (до 16.4) не шлёт Sec-Fetch-Dest: загрузку страницы тогда узнаём по Accept с text/html, а fetch() без него — предзагрузка.
  const accept = headers.get('accept');
  return accept !== null && !accept.includes('text/html');
}

export function proxy(request: NextRequest): NextResponse {
  if (isForeignOrigin(request)) {
    return NextResponse.json(err('FORBIDDEN', 'errors.forbidden', { meta: { reason: 'origin' } }), { status: 403 });
  }
  // Адрес сети возвращает в сеть (U.3.3): ссылка из «Задач» или закладка не должна показать меню ресторана поверх экрана сети.
  // Предзагрузка ссылок (заголовки `next-router-*prefetch`) cookie не трогает: иначе ссылка «Журнал» на экране ресторана сбросила бы место.
  const isPrefetch = isPrefetchRequest(request);
  const dropActAs = request.method === 'GET' && !isPrefetch && isNetworkPath(request.nextUrl.pathname) && request.cookies.has(ACT_AS_COOKIE);
  const needsDevice = !request.cookies.has(DEVICE_COOKIE);
  if (!dropActAs && !needsDevice) return NextResponse.next();

  const deviceId = crypto.randomUUID();
  if (needsDevice) request.cookies.set(DEVICE_COOKIE, deviceId); // сервер видит did уже в этом запросе
  if (dropActAs) request.cookies.delete(ACT_AS_COOKIE); // и уже без act_as
  const response = NextResponse.next({ request: { headers: request.headers } });
  if (needsDevice) {
    response.cookies.set(DEVICE_COOKIE, deviceId, {
      httpOnly: true, sameSite: 'lax', secure: appConfig.cookieSecure, maxAge: DEVICE_COOKIE_MAX_AGE, path: '/',
    });
  }
  if (dropActAs) response.cookies.delete(ACT_AS_COOKIE);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icons/|manifest.webmanifest).*)'],
};
