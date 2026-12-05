'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Tabs } from '@/ui/kit/Tabs';
import { activeTabId } from './tabs';
import { useNav } from './useNav';

/** Вкладки раздела сети из реестра (`NAV_ITEMS[].tabs`): ставятся первой строкой экрана раздела. Нет раздела или одна вкладка — ничего. */
export function SectionTabs() {
  const t = useTranslations();
  const nav = useNav();
  const pathname = usePathname();
  const query = useSearchParams();
  if (!nav) return null;
  const activeNav = nav.activeId(pathname, query);
  const tabs = nav.items.find((item) => item.id === activeNav)?.tabs ?? [];
  if (tabs.length < 2) return null;
  const activeId = activeTabId(tabs, pathname, query) ?? tabs[0]!.id;
  return (
    <div className="mb-4">
      <Tabs tabs={tabs.map((tab) => ({ id: tab.id, href: tab.href, label: t(tab.labelKey) }))} activeId={activeId} />
    </div>
  );
}
