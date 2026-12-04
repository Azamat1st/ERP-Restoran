// Владелец офлайн-данных на устройстве (§15): кто последним открыл главную закупщика со связью или кого подтвердил сервер.
// Страница формы из кэша service worker показывает форму и ставит закупки в очередь, только если она отрисована для него.
import type { Id } from '@/domain/platform/types';
import { warnOffline } from './idb';

const KEY = 'erp-offline-user';
export const WHOAMI_URL = '/offline/whoami';

export const deviceUser = {
  get(): Id | null {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  set(userId: Id): void {
    try {
      localStorage.setItem(KEY, userId);
    } catch (error) {
      warnOffline('device user set', error);
    }
  },
  clear(): void {
    try {
      localStorage.removeItem(KEY);
    } catch (error) {
      warnOffline('device user clear', error);
    }
  },
};
