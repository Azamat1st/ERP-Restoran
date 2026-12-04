import type { Role } from '@/domain/platform/types';

export type NavItem = { href: string; labelKey: string };

/** Нижнее меню сотрудника: «Главная · История · Профиль» (§13). */
export function staffNav(role: Role): NavItem[] {
  return [
    { href: role === 'purchaser' ? '/p' : '/l', labelKey: 'common.nav.home' },
    { href: '/history', labelKey: 'common.nav.history' },
    { href: '/profile', labelKey: 'common.nav.profile' },
  ];
}

/** Левое меню админа на ПК (≥ 1024 px). */
export const ADMIN_SIDE_NAV: NavItem[] = [
  { href: '/a', labelKey: 'common.nav.panel' },
  { href: '/a/alerts', labelKey: 'common.nav.alerts' },
  { href: '/a/journal', labelKey: 'common.nav.journal' },
  { href: '/a/reports', labelKey: 'common.nav.reports' },
  { href: '/a/suggestions', labelKey: 'common.nav.suggestions' },
  { href: '/a/directory/users', labelKey: 'common.nav.directory' },
  { href: '/a/settings', labelKey: 'common.nav.settings' },
  { href: '/a/act-as', labelKey: 'common.nav.actAs' },
];

/** Нижнее меню админа на телефоне: «Панель · Тревоги · Журнал · Ещё»; в «Ещё» — остальное. */
export const ADMIN_PHONE_NAV = ADMIN_SIDE_NAV.slice(0, 3);
export const ADMIN_MORE_NAV = ADMIN_SIDE_NAV.slice(3);

export function isActive(pathname: string, href: string): boolean {
  return href === '/a' ? pathname === '/a' : pathname === href || pathname.startsWith(`${href}/`);
}
