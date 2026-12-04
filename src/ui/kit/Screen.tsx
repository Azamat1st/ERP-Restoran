'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { Role } from '@/domain/platform/types';
import { Bell } from '@/ui/badges/Bell';
import { NavCount } from '@/ui/badges/NavCount';
import { AdminSendButton } from '@/ui/feedback/AdminSendButton';
import { ActingBanner } from '@/ui/identity/ActingBanner';
import { ADMIN_MORE_NAV, ADMIN_PHONE_NAV, ADMIN_SIDE_NAV, isActive, type NavItem, staffNav } from './nav';
import { PRIMARY_BUTTON } from './tone';
import { useViewer } from './viewer';

export type PrimaryAction = {
  labelKey: string;
  href?: string;
  onClick?: () => void;
  /** id формы — кнопка отправляет её (type="submit"). */
  form?: string;
  disabled?: boolean;
};

type ScreenProps = {
  titleKey: string;
  titleValues?: Record<string, string | number>;
  backHref?: string;
  /** Одно главное действие экрана — широкая кнопка внизу (§13 «Минимализм»). */
  primaryAction?: PrimaryAction;
  children: ReactNode;
};

/** Каркас экрана: шапка (заголовок, колокольчик, «Отправить админу» — не у админа), содержимое, главное действие, меню роли. */
export function Screen({ titleKey, titleValues, backHref, primaryAction, children }: ScreenProps) {
  const t = useTranslations();
  const viewer = useViewer();
  const role = viewer?.role ?? null;
  const isAdmin = role === 'admin';

  return (
    <div className={isAdmin ? 'lg:pl-64' : undefined}>
      {isAdmin && <AdminSideNav />}
      <header className="sticky top-0 z-20 flex min-h-14 items-center gap-1 border-b border-gray-200 bg-white px-2">
        {backHref && (
          <Link href={backHref} aria-label={t('common.nav.back')} className="flex size-12 items-center justify-center text-2xl">
            ←
          </Link>
        )}
        <h1 className="min-w-0 flex-1 truncate px-2 text-lg font-semibold">{t(titleKey, titleValues)}</h1>
        <Bell />
        {role && !isAdmin && <AdminSendButton />}
      </header>
      <ActingBanner />
      <main className="mx-auto w-full max-w-screen-md px-4 pb-44 pt-4 lg:max-w-none lg:pb-28">{children}</main>
      {primaryAction && <PrimaryBar action={primaryAction} hasNav={role !== null} isAdmin={isAdmin} />}
      {role && <BottomNav role={role} />}
    </div>
  );
}

function PrimaryBar({ action, hasNav, isAdmin }: { action: PrimaryAction; hasNav: boolean; isAdmin: boolean }) {
  const t = useTranslations();
  const position = hasNav ? (isAdmin ? 'bottom-16 lg:bottom-0 lg:left-64' : 'bottom-16') : 'bottom-0';
  return (
    <div className={`fixed inset-x-0 z-20 border-t border-gray-200 bg-white p-3 ${position}`}>
      {action.href ? (
        <Link href={action.href} className={PRIMARY_BUTTON}>
          {t(action.labelKey)}
        </Link>
      ) : (
        <button
          type={action.form ? 'submit' : 'button'}
          form={action.form}
          onClick={action.onClick}
          disabled={action.disabled}
          className={PRIMARY_BUTTON}
        >
          {t(action.labelKey)}
        </button>
      )}
    </div>
  );
}

function NavLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const t = useTranslations();
  const active = isActive(pathname, item.href);
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={`flex min-h-12 flex-1 items-center justify-center px-2 text-base ${active ? 'font-semibold text-gray-900' : 'text-gray-500'}`}
    >
      {t(item.labelKey)}<NavCount href={item.href} />
    </Link>
  );
}

function BottomNav({ role }: { role: Role }) {
  const t = useTranslations();
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const isAdmin = role === 'admin';
  const items = isAdmin ? ADMIN_PHONE_NAV : staffNav(role);

  return (
    <nav className={`fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white ${isAdmin ? 'lg:hidden' : ''}`}>
      {isAdmin && moreOpen && (
        <ul className="border-b border-gray-200">
          {ADMIN_MORE_NAV.map((item) => (
            <li key={item.href}>
              <Link href={item.href} onClick={() => setMoreOpen(false)} className="flex min-h-12 items-center px-4 text-base">
                {t(item.labelKey)}<NavCount href={item.href} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="flex h-16 items-stretch">
        {items.map((item) => (
          <NavLink key={item.href} item={item} pathname={pathname} />
        ))}
        {isAdmin && (
          <button
            type="button"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((open) => !open)}
            className="flex min-h-12 flex-1 items-center justify-center px-2 text-base text-gray-500"
          >
            {t('common.nav.more')}
          </button>
        )}
      </div>
    </nav>
  );
}

function AdminSideNav() {
  const t = useTranslations();
  const pathname = usePathname();
  return (
    <nav className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-gray-200 bg-gray-50 p-3 lg:block">
      <div className="px-3 pb-4 pt-2 text-xl font-bold">{t('common.app.name')}</div>
      <ul className="space-y-1">
        {ADMIN_SIDE_NAV.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-12 items-center rounded-lg px-3 text-base ${active ? 'bg-white font-semibold shadow-sm' : 'text-gray-700'}`}
              >
                {t(item.labelKey)}<NavCount href={item.href} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
