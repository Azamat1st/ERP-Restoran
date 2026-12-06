'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useBadges } from '@/ui/badges/store';
import { AdminSendButton } from '@/ui/feedback/AdminSendButton';
import { ActingBanner } from '@/ui/identity/ActingBanner';
import { PROFILE_HREF, TASKS_HREF } from '@/ui/nav/navFor';
import { useNav } from '@/ui/nav/useNav';
import { WorkspaceSwitcher } from '@/ui/nav/WorkspaceSwitcher';
import { BottomNav } from './BottomNav';
import { HelpButton } from './Help';
import { Icon } from './Icon';
import type { NavEntry } from './NavItemLink';
import { Sidebar } from './Sidebar';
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
  /** Заголовок экрана. Не задан — подпись пункта меню, на котором открыт адрес (реестр `nav`). */
  titleKey?: string;
  titleValues?: Record<string, string | number>;
  backHref?: string;
  /** Одно главное действие экрана: на телефоне — широкая кнопка внизу вместо меню, на компьютере — справа в шапке. */
  primaryAction?: PrimaryAction;
  /** id раздела для «?»: текст берётся из `help.<id>.what`; не задан — id пункта меню. */
  helpId?: string;
  /** Вкладки-ссылки под шапкой: у каждой свой адрес. */
  tabs?: ScreenTabs;
  children: ReactNode;
};

/** Роли с боковой панелью на компьютере: рабочие места за столом. Остальные работают с телефона. */
export const SIDEBAR_ROLES = ['admin', 'chief_accountant', 'ip_accountant'] as const;
/** Пункты, у которых на значке открытые тревоги и новые предложения (U-25). */
const CONTROL_ID = 'net_control';

/**
 * Каркас экрана D·Nur — единственный. Телефон: шапка («←», заголовок до двух строк, «?»), содержимое и внизу
 * одно из двух: главная кнопка или меню «Главная · Задачи · История или Разделы · Профиль». Компьютер: боковая панель по `navFor`.
 * Колокольчика и «Отправить админу» в шапке нет: дела — в «Задачах», «Написать админу» — в листе «?».
 */
export function Screen({ titleKey, titleValues, backHref, primaryAction, helpId, tabs, children }: ScreenProps) {
  const t = useTranslations();
  const pathname = usePathname();
  const query = useSearchParams();
  const viewer = useViewer();
  const nav = useNav();
  const role = viewer?.role ?? null;
  const hasSidebar = role !== null && (SIDEBAR_ROLES as readonly string[]).includes(role);
  const badges = useBadges(viewer !== null);
  const activeId = nav?.activeId(pathname, query) ?? null;
  const resolvedTitleKey = titleKey ?? nav?.titleFor(pathname, query) ?? null;
  const title = resolvedTitleKey ? t(resolvedTitleKey, titleValues) : '';
  const tasksCount = badges?.taskCount ?? 0;
  const controlCount = badges ? badges.openAlerts + badges.newSuggestions : 0;

  const linkEntry = (link: { id: string; href: string; labelKey: string; icon: NavEntry['icon']; tourId?: string }): NavEntry => ({
    href: link.href, label: t(link.labelKey), icon: link.icon, tourId: link.tourId ?? link.id,
    count: link.id === CONTROL_ID ? controlCount : 0,
  });
  const activeHref = nav?.items.find((i) => i.id === activeId)?.href ?? null;
  const isActive = (href: string) => (href === TASKS_HREF || href === PROFILE_HREF ? pathname === href : href === activeHref);
  const bottomItems: NavEntry[] = (nav?.bottom ?? []).map((b) => ({
    href: b.href, label: t(b.labelKey), icon: b.icon, tourId: `bottom-${b.id}`, count: b.id === 'tasks' ? tasksCount : 0,
  }));
  // Внизу закреплено одно (N4): есть главная кнопка — меню на телефоне не рисуется.
  const showBottomNav = role !== null && !primaryAction;
  const bottomBar = primaryAction ? '5.5rem' : showBottomNav ? '4.5rem' : '0px';

  return (
    <div className={hasSidebar ? 'lg:flex lg:min-h-dvh lg:bg-night lg:pl-sidebar' : undefined} style={{ ['--bottom-bar' as string]: bottomBar }}>
      {hasSidebar && nav && (
        <Sidebar
          brand={t('common.app.name')}
          label={t('kit.nav.main')}
          groups={nav.groups.map((g) => ({ title: g.titleKey ? t(g.titleKey) : undefined, items: g.items.map(linkEntry) }))}
          isActive={isActive}
          switcher={<WorkspaceSwitcher />}
          footer={[
            { href: TASKS_HREF, label: t('nav.tasks'), icon: 'list-checks', count: tasksCount, tourId: 'bottom-tasks' },
            { href: PROFILE_HREF, label: t('common.nav.profile'), icon: 'user', tourId: 'bottom-profile' },
          ]}
        />
      )}
      <div className={hasSidebar ? 'min-w-0 flex-1 lg:my-3 lg:mr-3 lg:rounded-panel lg:bg-surface' : undefined}>
        <header className="sticky top-0 z-20 flex min-h-14 items-center gap-1 bg-surface px-2 lg:rounded-t-panel lg:px-6">
          {backHref && (
            <Link href={backHref} aria-label={t('common.nav.back')} className="flex size-tap shrink-0 items-center justify-center rounded-full text-ink">
              <Icon name="arrow-left" />
            </Link>
          )}
          <h1 className="line-clamp-2 min-w-0 flex-1 px-2 text-h2 font-semibold lg:text-h1">{title}</h1>
          <HelpButton title={title} helpId={helpId ?? nav?.helpFor(pathname, query) ?? undefined} extra={role && role !== 'admin' ? <AdminSendButton /> : undefined} />
          {primaryAction && (
            <div className="ml-2 hidden w-56 lg:block">
              <PrimaryButton action={primaryAction} />
            </div>
          )}
        </header>
        <ActingBanner />
        <main
          className={`mx-auto w-full max-w-screen-md px-4 pt-2 lg:max-w-none lg:px-6 ${primaryAction ? 'pb-32 lg:pb-8' : showBottomNav ? (hasSidebar ? 'pb-28 lg:pb-8' : 'pb-28') : 'pb-8'}`}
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
      {showBottomNav && <BottomNav items={bottomItems} isActive={isActive} hideOnDesktop={hasSidebar} label={t('kit.nav.main')} />}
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
