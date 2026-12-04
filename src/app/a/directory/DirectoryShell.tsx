'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Screen } from '@/ui/kit/Screen';

const TABS = [
  ['users', 'catalog.tabs.users'], ['workers', 'catalog.tabs.workers'], ['locations', 'catalog.tabs.locations'],
  ['products', 'catalog.tabs.products'], ['suppliers', 'catalog.tabs.suppliers'], ['min-stock', 'catalog.tabs.minStock'],
] as const;

export function DirectoryShell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const pathname = usePathname();
  return (
    <Screen titleKey="common.nav.directory">
      <nav className="mb-4 flex flex-wrap gap-2">
        {TABS.map(([slug, labelKey]) => {
          const href = `/a/directory/${slug}`;
          const active = pathname.startsWith(href);
          return (
            <Link key={slug} href={href} aria-current={active ? 'page' : undefined}
              className={`flex min-h-12 items-center rounded-xl border px-4 text-base ${active ? 'border-gray-900 font-semibold' : 'border-gray-300'}`}>
              {t(labelKey)}
            </Link>
          );
        })}
      </nav>
      {children}
    </Screen>
  );
}
