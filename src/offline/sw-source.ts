// Текст service worker (§15). Кэш назван по id сборки; старые удаляются при активации.
// Оболочка: /p/purchase, /l/report (смена без сети) и /offline (+ их /_next/static и шрифты D·Nur, на которые ссылаются CSS), значки. /_next/static — «сначала кэш»; переходы — «сначала сеть»,
// без сети — из кэша, иначе /offline. Остальное (API, RSC, POST) идёт мимо: очередь сама разбирается с отказами сети.
export const SHELL_MARKER = 'data-offline-shell';
export const CACHE_PREFIX = 'erp-shell-';
/** Страницы оболочки. Обе несут данные вошедшего (зритель в корневом layout) — при выходе и входе их стирает forgetOfflineUser. */
export const SHELL_PAGES = ['/p/purchase', '/l/report', '/offline'];
/** Сообщение странице → service worker: заново положить оболочку под текущей сессией (главная со связью). */
/** Страницы, которые кладутся в кэш, только если в них есть метка оболочки (иначе это пустой ответ без сессии или чужая роль). */
export const MARKER_PAGES = ['/p/purchase', '/l/report'];
export const WARM_SHELL = 'warm-shell';

export function serviceWorkerSource(buildId: string): string {
  return String.raw`'use strict';
const CACHE_PREFIX = ${JSON.stringify(CACHE_PREFIX)};
const CACHE = CACHE_PREFIX + ${JSON.stringify(buildId)};
const SHELL_PAGES = ${JSON.stringify(SHELL_PAGES)};
const MARKER_PAGES = ${JSON.stringify(MARKER_PAGES)};
const WARM_SHELL = ${JSON.stringify(WARM_SHELL)};
// Без сети, когда оболочки нет (стёрта при выходе): страница без данных пользователя.
const OFFLINE_STUB = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<title>ERP</title></head><body style="font-family:sans-serif;padding:16px"><h1>Нет связи · Aloqa yoʻq</h1><p><a href="/p">ERP</a></p></body></html>';
const SHELL_FILES = ['/icons/icon-192.png', '/icons/icon-512.png', '/manifest.webmanifest'];
const MARKER = ${JSON.stringify(SHELL_MARKER)};
const ASSET_RE = /(?:\/_next\/)?static\/(?:chunks|css|media)\/[^"'\s)\\]+/g;

function assetsOf(html) {
  const found = html.match(ASSET_RE) || [];
  return Array.from(new Set(found.map((a) => (a.startsWith('/_next/') ? a : '/_next/' + a))));
}

// Страницу оболочки кладём, только если это она, а не пустой ответ без сессии.
async function keepPage(cache, path, response) {
  if (!response.ok || response.redirected) return;
  const html = await response.clone().text();
  if (MARKER_PAGES.includes(path) && !html.includes(MARKER)) return;
  await cache.put(path, response.clone());
  await Promise.all(assetsOf(html).map((a) => keepAsset(cache, a).catch(() => undefined)));
}

// Файл сборки кладём один раз. У CSS читаем @font-face: файлы шрифтов лежат только в нём, а не в HTML страницы,
// и без них первый вход без сети шёл бы системным шрифтом.
async function keepAsset(cache, asset) {
  let hit = await cache.match(asset);
  if (!hit) {
    await cache.add(asset);
    hit = await cache.match(asset);
  }
  if (!hit || !/\.css(\?|$)/.test(asset)) return;
  const fonts = assetsOf(await hit.clone().text()).filter((a) => a.includes('/static/media/'));
  await Promise.all(fonts.map((f) => keepAsset(cache, f).catch(() => undefined)));
}

async function precache() {
  const cache = await caches.open(CACHE);
  await Promise.all(SHELL_FILES.map((f) => cache.match(f).then((hit) => hit || cache.add(f)).catch(() => undefined)));
  for (const path of SHELL_PAGES) {
    try {
      await keepPage(cache, path, await fetch(path, { credentials: 'same-origin', cache: 'no-store' }));
    } catch (error) {
      // без сети при установке — оболочка доберётся при следующем переходе
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === WARM_SHELL) event.waitUntil(precache());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function networkFirst(request) {
  const path = new URL(request.url).pathname;
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (SHELL_PAGES.includes(path)) await keepPage(cache, path, response).catch(() => undefined);
    return response;
  } catch (error) {
    return (await cache.match(path)) || (await cache.match('/offline'))
      || new Response(OFFLINE_STUB, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/_next/static/') || SHELL_FILES.includes(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (request.mode === 'navigate') event.respondWith(networkFirst(request));
});
`;
}
