import type { Role } from '@/domain/platform/types';
import type { IconName } from './Icon';

/** Пункт меню: адрес, ключ подписи, иконка. `tourId` — якорь экскурсии (по умолчанию — адрес). */
export type NavItem = { href: string; labelKey: string; icon: IconName; tourId?: string };

/**
 * Переходный реестр: меню первого круга. Его заменит `navFor` (таск 05, «Навигация»): кит рисует любой список
 * `NavItem`, откуда бы он ни пришёл, поэтому панель и нижнее меню менять при этом не придётся.
 */

/** Нижнее меню сотрудника: «Главная · История · Профиль» (§13). */
export function staffNav(role: Role): NavItem[] {
  return [
    { href: role === 'purchaser' ? '/p' : '/l', labelKey: 'common.nav.home', icon: 'home' },
    { href: '/history', labelKey: 'common.nav.history', icon: 'history' },
    { href: '/profile', labelKey: 'common.nav.profile', icon: 'user' },
  ];
}

/** Левое меню админа на ПК (≥ 1024 px). */
export const ADMIN_SIDE_NAV: NavItem[] = [
  { href: '/a', labelKey: 'common.nav.panel', icon: 'layout' },
  { href: '/a/alerts', labelKey: 'common.nav.alerts', icon: 'circle-alert' },
  { href: '/a/journal', labelKey: 'common.nav.journal', icon: 'file' },
  { href: '/a/reports', labelKey: 'common.nav.reports', icon: 'chart' },
  { href: '/a/suggestions', labelKey: 'common.nav.suggestions', icon: 'lightbulb' },
  { href: '/a/directory/users', labelKey: 'common.nav.directory', icon: 'clipboard' },
  { href: '/a/settings', labelKey: 'common.nav.settings', icon: 'settings' },
  { href: '/a/act-as', labelKey: 'common.nav.actAs', icon: 'users' },
];

/** Профиль — у каждой роли, внизу панели и отдельно от разделов (N11). */
export const PROFILE_NAV: NavItem = { href: '/profile', labelKey: 'common.nav.profile', icon: 'user' };

/** Нижнее меню админа на телефоне: «Панель · Тревоги · Журнал · Ещё»; в «Ещё» — остальное. */
export const ADMIN_PHONE_NAV = ADMIN_SIDE_NAV.slice(0, 3);
export const ADMIN_MORE_NAV = ADMIN_SIDE_NAV.slice(3);

export function isActive(pathname: string, href: string): boolean {
  return href === '/a' ? pathname === '/a' : pathname === href || pathname.startsWith(`${href}/`);
}
