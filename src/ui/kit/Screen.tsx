'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Bell } from '@/ui/badges/Bell';
import { useBadges } from '@/ui/badges/store';
import { AdminSendButton } from '@/ui/feedback/AdminSendButton';
import { ActingBanner } from '@/ui/identity/ActingBanner';
import { BottomNav } from './BottomNav';
import { HelpButton } from './Help';
import { Icon } from './Icon';
import { ADMIN_MORE_NAV, ADMIN_PHONE_NAV, ADMIN_SIDE_NAV, isActive, type NavItem, PROFILE_NAV, staffNav } from './nav';
import type { NavEntry } from './NavItemLink';
import { Sidebar } from './Sidebar';
import { Switcher } from './Switcher';
import { type TabItem, Tabs } from './Tabs';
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

export type ScreenTabs = { items: readonly TabItem[]; activeId: string };

type ScreenProps = {
  titleKey: string;
  titleValues?: Record<string, string | number>;
  backHref?: string;
  /** Одно главное действие экрана: на телефоне — широкая кнопка внизу вместо меню, на компьютере — справа в шапке. */
  primaryAction?: PrimaryAction;
  /** id раздела для «?»: текст берётся из `help.<id>.what`. */
  helpId?: string;
  /** Вкладки-ссылки под шапкой: у каждой свой адрес. */
  tabs?: ScreenTabs;
  children: ReactNode;
};

/** Счётчики пунктов админа: открытые тревоги и новые предложения. Переходный слой до таска «Задачи». */
const ADMIN_COUNT: Record<string, 'openAlerts' | 'newSuggestions'> = { '/a/alerts': 'openAlerts', '/a/suggestions': 'newSuggestions' };

/**
 * Каркас экрана D·Nur — единственный. Телефон: шапка («←», заголовок до двух строк, «?»), содержимое и внизу
 * одно из двух: главная кнопка или меню. Компьютер у админа: боковая панель слева и рабочее поле справа.
 * Переходные части шапки — колокольчик и «Отправить админу»: они уходят, когда у экранов появятся «Задачи» (таск 05).
 */
export function Screen({ titleKey, titleValues, backHref, primaryAction, helpId, tabs, children }: ScreenProps) {
  const t = useTranslations();
  const pathname = usePathname();
  const viewer = useViewer();
  const role = viewer?.role ?? null;
  const isAdmin = role === 'admin';
  const badges = useBadges(isAdmin);
  const title = t(titleKey, titleValues);

  const entry = (item: NavItem): NavEntry => {
    const field = ADMIN_COUNT[item.href];
    return { href: item.href, label: t(item.labelKey), icon: item.icon, tourId: item.tourId, count: field && badges ? badges[field] : 0 };
  };
  const active = (href: string) => isActive(pathname, href);
  const bottomItems = role ? (isAdmin ? ADMIN_PHONE_NAV : staffNav(role)).map(entry) : [];
  const moreItems = isAdmin ? ADMIN_MORE_NAV.map(entry) : [];
  // Внизу закреплено одно (N4): есть главная кнопка — меню на телефоне не рисуется.
  const showBottomNav = role !== null && !primaryAction;

  return (
    <div className={isAdmin ? 'lg:flex lg:min-h-dvh lg:bg-night lg:pl-sidebar' : undefined}>
      {isAdmin && (
        <Sidebar
          brand={t('common.app.name')}
          label={t('kit.nav.main')}
          groups={[{ items: ADMIN_SIDE_NAV.map(entry) }]}
          isActive={active}
          switcher={<Switcher place={viewer?.actingLocation?.name ?? t('kit.switcher.network')} />}
          footer={[entry(PROFILE_NAV)]}
        />
      )}
      <div className={isAdmin ? 'min-w-0 flex-1 lg:my-3 lg:mr-3 lg:rounded-panel lg:bg-surface' : undefined}>
        <header className="sticky top-0 z-20 flex min-h-14 items-center gap-1 bg-surface px-2 lg:rounded-t-panel lg:px-6">
          {backHref && (
            <Link href={backHref} aria-label={t('common.nav.back')} className="flex size-tap shrink-0 items-center justify-center rounded-full text-ink">
              <Icon name="arrow-left" />
            </Link>
          )}
          <h1 className="line-clamp-2 min-w-0 flex-1 px-2 text-h2 font-semibold lg:text-h1">{title}</h1>
          <Bell />
          {role && !isAdmin && <AdminSendButton />}
          <HelpButton title={title} helpId={helpId} />
          {primaryAction && (
            <div className="ml-2 hidden w-56 lg:block">
              <PrimaryButton action={primaryAction} />
            </div>
          )}
        </header>
        <ActingBanner />
        <main
          className={`mx-auto w-full max-w-screen-md px-4 pt-2 lg:max-w-none lg:px-6 ${primaryAction ? 'pb-32 lg:pb-8' : showBottomNav ? (isAdmin ? 'pb-28 lg:pb-8' : 'pb-28') : 'pb-8'}`}
        >
          {tabs && (
            <div className="mb-4">
              <Tabs tabs={tabs.items} activeId={tabs.activeId} />
            </div>
          )}
          {children}
        </main>
      </div>
      {primaryAction && (
        <div className="pb-safe fixed inset-x-0 bottom-0 z-30 bg-surface lg:hidden">
          <div className="mx-auto max-w-screen-md px-4 pb-4 pt-3">
            <PrimaryButton action={primaryAction} />
          </div>
        </div>
      )}
      {showBottomNav && (
        <BottomNav items={bottomItems} more={moreItems} isActive={active} hideOnDesktop={isAdmin} label={t('kit.nav.main')} />
      )}
    </div>
  );
}

function PrimaryButton({ action }: { action: PrimaryAction }) {
  const t = useTranslations();
  return action.href ? (
    <Link href={action.href} className={PRIMARY_BUTTON} data-tour="primary">
      {t(action.labelKey)}
    </Link>
  ) : (
    <button
      type={action.form ? 'submit' : 'button'}
      form={action.form}
      onClick={action.onClick}
      disabled={action.disabled}
      className={PRIMARY_BUTTON}
      data-tour="primary"
    >
      {t(action.labelKey)}
    </button>
  );
}
