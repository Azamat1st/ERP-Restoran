/** Адрес для «←»: путь с запросом из Referer того же сайта. Не тот сайт, сам документ или мусор — запасной адрес. */
export function backTargetFrom(referer: string | null, host: string | null, documentId: string, fallback: string): string {
  if (!referer) return fallback;
  try {
    const url = new URL(referer);
    if (url.host !== host || url.pathname.startsWith(`/doc/${documentId}`)) return fallback;
    // Ровно один «/» в начале: «//evil.com/x» браузер прочёл бы как адрес другого сайта.
    const path = `/${url.pathname.replace(/^\/+/, '')}${url.search}`;
    return path.startsWith('//') ? fallback : path;
  } catch {
    return fallback;
  }
}
