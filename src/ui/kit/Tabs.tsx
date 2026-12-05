'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Icon } from './Icon';
import { Sheet } from './Sheet';
import { type TabItem, splitTabs } from './tabSplit';

export type { TabItem };

function TabLink({ tab, active }: { tab: TabItem; active: boolean }) {
  return (
    <Link
      href={tab.href}
      aria-current={active ? 'page' : undefined}
      data-tour={tab.tourId ?? tab.id}
      className={`inline-flex min-h-tap shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-4 text-body font-semibold ${active ? 'bg-black text-white' : 'bg-white text-ink'}`}
    >
      {tab.label}
      {tab.count !== undefined && <span className={`text-small tabular-nums ${active ? 'text-on-dark-muted' : 'text-ink-muted'}`}>{tab.count}</span>}
    </Link>
  );
}

/**
 * Вкладки-ссылки: у каждой свой адрес. На телефоне — не больше четырёх, остальные под «Ещё ▾»; от 1024 px — все.
 */
export function Tabs({ tabs, activeId }: { tabs: readonly TabItem[]; activeId: string }) {
  const t = useTranslations('common.nav');
  const tabsLabel = useTranslations('kit.nav')('tabs');
  const [moreOpen, setMoreOpen] = useState(false);
  const { visible, overflow } = splitTabs(tabs, activeId);
  const row = 'flex flex-wrap items-center gap-2';
  if (overflow.length === 0) {
    return (
      <nav className={row} aria-label={tabsLabel}>
        {tabs.map((tab) => (
          <TabLink key={tab.id} tab={tab} active={tab.id === activeId} />
        ))}
      </nav>
    );
  }
  return (
    <>
      <nav className={`${row} lg:hidden`} aria-label={tabsLabel}>
        {visible.map((tab) => (
          <TabLink key={tab.id} tab={tab} active={tab.id === activeId} />
        ))}
        <button
          type="button"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          data-tour="tabs-more"
          className="inline-flex min-h-tap items-center gap-1 rounded-pill bg-white px-4 text-body font-semibold text-ink"
        >
          {t('more')}
          <Icon name="chevron-down" size={16} />
        </button>
      </nav>
      <nav className={`hidden ${row} lg:flex`} aria-label={tabsLabel}>
        {tabs.map((tab) => (
          <TabLink key={tab.id} tab={tab} active={tab.id === activeId} />
        ))}
      </nav>
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={t('more')}>
        <ul className="flex flex-col gap-2">
          {overflow.map((tab) => (
            <li key={tab.id}>
              <Link
                href={tab.href}
                onClick={() => setMoreOpen(false)}
                className="flex min-h-row items-center justify-between gap-3 rounded-control bg-surface px-4 text-body font-semibold text-ink"
              >
                {tab.label}
                {tab.count !== undefined && <span className="text-small tabular-nums text-ink-muted">{tab.count}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
