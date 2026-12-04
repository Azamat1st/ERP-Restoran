// Регистрация service worker — только в собранной версии (§2): в разработке кэш путал бы правки.
import { warnOffline } from './idb';
import { WARM_SHELL } from './sw-source';

export const SW_URL = '/sw.js';

const swAvailable = () => process.env.NODE_ENV === 'production' && typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

export function registerServiceWorker(): void {
  if (!swAvailable()) return;
  navigator.serviceWorker.register(SW_URL, { scope: '/' }).catch((error: unknown) => warnOffline('sw register', error));
}

/** Главная со связью: оболочка заново кладётся под текущей сессией — после входа она принадлежит вошедшему. */
export function warmShell(): void {
  if (!swAvailable()) return;
  navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: WARM_SHELL })).catch((error: unknown) => warnOffline('sw warm', error));
}
