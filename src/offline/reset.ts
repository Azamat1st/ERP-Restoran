// Выход и вход (§15, деньги): с устройства стираются справочные данные с ценами, черновики форм и страницы с данными пользователя из кэша
// service worker. Очередь отправки остаётся — её элементы уходят только под сессией владельца.
import type { Id, Result } from '@/domain/platform/types';
import { drafts } from '@/ui/kit/drafts';
import { deviceUser, WHOAMI_URL } from './device-user';
import { offlineDb, warnOffline } from './idb';
import { forgetShiftSecrets } from './shift-secrets';
import { CACHE_PREFIX, SHELL_PAGES } from './sw-source';

/** Страницы оболочки несут зрителя (корневой layout) и данные закупщика — после смены пользователя их быть не должно. */
async function purgeUserPages(): Promise<void> {
  if (typeof caches === 'undefined') return;
  const names = (await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX));
  await Promise.all(names.map(async (name) => {
    const cache = await caches.open(name);
    await Promise.all(SHELL_PAGES.map((page) => cache.delete(page)));
  }));
}

/** Зовут выход и успешный вход. Никогда не бросает: сбой пишется в консоль, а владелец уже сброшен — чужая форма не откроется. */
export async function forgetOfflineUser(): Promise<void> {
  deviceUser.clear();
  try {
    drafts.clearAll(); // черновики форм точки (кит, localStorage) — без человека в ключе
  } catch (e) {
    warnOffline('forget drafts', e);
  }
  const results = await Promise.allSettled([offlineDb().then((db) => db.clear('bootstrap')), purgeUserPages(), forgetShiftSecrets()]);
  for (const r of results) if (r.status === 'rejected') warnOffline('forget user', r.reason);
}

/** Отрисована ли страница для того, кто сейчас владеет устройством. Без подтверждения (нет сети, чужая сессия) — нет. */
export async function confirmDeviceUser(userId: Id): Promise<boolean> {
  if (deviceUser.get() === userId) return true;
  try {
    const r = (await (await fetch(WHOAMI_URL, { cache: 'no-store', credentials: 'same-origin' })).json()) as Result<{ userId: Id }>;
    if (r.ok && r.data.userId === userId) {
      deviceUser.set(userId);
      return true;
    }
    await forgetOfflineUser(); // страница из кэша чужого или закрытого входа
  } catch {
    // без сети подтвердить некому
  }
  return false;
}
