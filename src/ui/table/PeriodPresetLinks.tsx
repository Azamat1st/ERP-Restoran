'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

type Range = { from: string; to: string };

// rounded-full, а не rounded-pill: экскурсия ставит data-tour только на ссылки-кнопки (`ANCHORABLE` в ui/tour/autoAnchors.ts).
const PILL = 'inline-flex min-h-tap items-center rounded-full bg-white px-4 text-small font-semibold text-ink aria-[current=true]:bg-black aria-[current=true]:text-white';

/**
 * Ссылки периода: меняют в адресе только `<filterId>_from|_to`, остальные параметры — и те, что фильтры
 * применили без перезагрузки (`history.replaceState` в DataTableView), — остаются.
 */
export function PeriodPresetLinks({ filterId, prevWeek, prevMonth }: { filterId: string; prevWeek: Range; prevMonth: Range }) {
  const t = useTranslations();
  const pathname = usePathname();
  const params = useSearchParams();
  const hrefOf = (range: Range) => {
    const next = new URLSearchParams(params.toString());
    next.set(`${filterId}_from`, range.from);
    next.set(`${filterId}_to`, range.to);
    return `${pathname}?${next.toString()}`;
  };
  const currentOf = (range: Range) =>
    (params.get(`${filterId}_from`) === range.from && params.get(`${filterId}_to`) === range.to ? 'true' : undefined);
  return (
    <div role="group" aria-label={t('dashboard.filter.period')} className="mb-3 flex flex-wrap gap-2">
      <Link href={hrefOf(prevWeek)} className={PILL} aria-current={currentOf(prevWeek)} data-testid="preset-prev-week">{t('reports.preset.prevWeek')}</Link>
      <Link href={hrefOf(prevMonth)} className={PILL} aria-current={currentOf(prevMonth)} data-testid="preset-prev-month">{t('reports.preset.prevMonth')}</Link>
    </div>
  );
}
