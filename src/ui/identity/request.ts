// Разбор запроса для входа: куда вернуть после входа и с какого IP пришли. Чистые функции — проверяются тестами.

/**
 * Адрес возврата после входа: next разбирается относительно своего origin и принимается, только если origin тот же.
 * Отказ (null) — «//host», «/\host», чужой URL, «javascript:», путь, который после раскодирования начинается с «//», и сам /login.
 */
export function safeNext(next: string | null | undefined, origin: string): string | null {
  if (!next) return null;
  let url: URL;
  try {
    url = new URL(next, origin);
  } catch {
    return null; // не разбирается — не адрес
  }
  if (url.origin !== new URL(origin).origin) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return null; // битое %-кодирование
  }
  if (decoded.startsWith('//') || decoded.includes('\\')) return null;
  if (url.pathname === '/login' || url.pathname.startsWith('/login/')) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * IP для счётчика неудач входа: крайний правый элемент x-forwarded-for — его дописывает ближайший доверенный прокси,
 * левые элементы присылает клиент. x-real-ip не читается: его клиент ставит сам.
 */
export function clientIp(headers: { get(name: string): string | null }): string | null {
  const parts = (headers.get('x-forwarded-for') ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  return parts.at(-1) ?? null;
}
