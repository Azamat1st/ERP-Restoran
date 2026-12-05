'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge } from './Badge';
import { Icon } from './Icon';
import type { NavEntry } from './NavItemLink';
import { Sheet } from './Sheet';

/** Нижнее меню: не больше четырёх пунктов (N1). */
export const BOTTOM_NAV_MAX = 4;

type BottomNavProps = {
  items: readonly NavEntry[];
  isActive: (href: string) => boolean;
  /** Остальные пункты под последним местом «Ещё»; тогда на видимые остаётся три. */
  more?: readonly NavEntry[];
  /** От 1024 px меню прячется, если место займёт боковая панель. */
  hideOnDesktop?: boolean;
  label: string;
};

/** Нижнее меню телефона: иконка и подпись, активный с `aria-current`; над safe-area, цель ≥ 56 px. */
export function BottomNav({ items, isActive, more = [], hideOnDesktop = false, label }: BottomNavProps) {
  const t = useTranslations('common.nav');
  const [moreOpen, setMoreOpen] = useState(false);
  const visible = items.slice(0, more.length > 0 ? BOTTOM_NAV_MAX - 1 : BOTTOM_NAV_MAX);
  const cell = 'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-small';
  return (
    <nav aria-label={label} className={`pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line-divider bg-white ${hideOnDesktop ? 'lg:hidden' : ''}`}>
      <div className="mx-auto flex max-w-xl items-stretch">
        {visible.map((item) => {
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              data-tour={item.tourId ?? item.href}
              className={`${cell} ${active ? 'font-semibold text-ink' : 'text-ink-muted'}`}
            >
              <Icon name={item.icon} />
              <span className="max-w-full truncate">{item.label}</span>
              {item.count !== undefined && item.count > 0 && (
                <span className="absolute right-1/4 top-1">
                  <Badge label={String(item.count)}>{item.count}</Badge>
                </span>
              )}
            </Link>
          );
        })}
        {more.length > 0 && (
          <button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)} data-tour="nav-more" className={`${cell} text-ink-muted`}>
            <Icon name="menu" />
            <span>{t('more')}</span>
          </button>
        )}
      </div>
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={t('more')}>
        <ul className="flex flex-col gap-2">
          {more.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={() => setMoreOpen(false)}
                aria-current={isActive(item.href) ? 'page' : undefined}
                className="flex min-h-row items-center gap-3 rounded-control bg-surface px-4 text-body font-semibold text-ink"
              >
                <Icon name={item.icon} size={20} />
                <span className="flex-1">{item.label}</span>
                {item.count !== undefined && item.count > 0 && <Badge label={String(item.count)}>{item.count}</Badge>}
              </Link>
            </li>
          ))}
        </ul>
      </Sheet>
    </nav>
  );
}
