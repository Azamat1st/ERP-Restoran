'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useViewer } from '@/ui/kit/viewer';
import { totalOf, useBadges } from './store';

const NOTIFICATIONS_HREF = '/notifications';

/** Колокольчик в шапке: счётчик своих дел, обновляется раз в минуту, пока страница открыта; ведёт на /notifications. */
export function Bell() {
  const t = useTranslations();
  const viewer = useViewer();
  const badges = useBadges(viewer !== null);
  if (!viewer) return null;
  const count = totalOf(badges);
  return (
    <Link href={NOTIFICATIONS_HREF} aria-label={t('badges.bellCount', { count })} data-testid="bell"
      className="relative flex size-12 items-center justify-center text-gray-700">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {count > 0 && (
        <span className="absolute right-0.5 top-0.5 flex min-w-6 items-center justify-center rounded-full bg-red-600 px-1 text-base font-semibold leading-6 text-white">
          {count}
        </span>
      )}
    </Link>
  );
}
