// Вкладки раздела (U.3.4): активная — та, чей адрес и параметры совпадают с текущими, точнее — выше.
import type { NavTab } from './registry';

/** Какая вкладка раздела подсвечена на адресе. Пусто — первая. Чистая функция: проверяется без браузера. */
export function activeTabId(tabs: readonly NavTab[], pathname: string, query: URLSearchParams): string | null {
  let best: { id: string; score: number } | null = null;
  for (const tab of tabs) {
    const url = new URL(tab.href, 'http://local');
    const onPath = pathname === url.pathname || pathname.startsWith(`${url.pathname}/`);
    const params = [...url.searchParams.entries()];
    if (!onPath || !params.every(([name, value]) => query.get(name) === value)) continue;
    const score = url.pathname.length + params.length * 1000;
    if (!best || score > best.score) best = { id: tab.id, score };
  }
  return best?.id ?? tabs[0]?.id ?? null;
}
