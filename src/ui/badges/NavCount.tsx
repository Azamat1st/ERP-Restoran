'use client';

import { useTranslations } from 'next-intl';
import type { Badges } from '@/domain/reports/types';
import { useBadges } from './store';

/** Пункты меню админа со счётчиком: открытые тревоги и новые предложения. */
const NAV_BADGE: Record<string, keyof Badges> = { '/a/alerts': 'openAlerts', '/a/suggestions': 'newSuggestions' };

/** Счётчик в пункте меню (место в Screen); у остальных пунктов ничего не рисует и не опрашивает. */
export function NavCount({ href }: { href: string }) {
  const t = useTranslations();
  const field = NAV_BADGE[href];
  const badges = useBadges(field !== undefined);
  const count = field && badges ? badges[field] : 0;
  if (!count) return null;
  return (
    <span aria-label={t('badges.navCount', { count })}
      className="ml-2 inline-flex min-w-6 items-center justify-center rounded-full bg-red-600 px-1.5 text-base font-semibold leading-6 text-white">
      {count}
    </span>
  );
}
