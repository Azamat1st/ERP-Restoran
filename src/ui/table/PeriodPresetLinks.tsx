'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { PillLink } from '@/ui/kit/PillLink';

type Range = { from: string; to: string };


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
    params.get(`${filterId}_from`) === range.from && params.get(`${filterId}_to`) === range.to;
  return (
    <div role="group" aria-label={t('dashboard.filter.period')} className="mb-3 flex flex-wrap gap-2">
      {/* anchorable: экскурсия ставит data-tour на эти ссылки по подписи. */}
      <PillLink anchorable href={hrefOf(prevWeek)} current={currentOf(prevWeek)} data-testid="preset-prev-week">{t('reports.preset.prevWeek')}</PillLink>
      <PillLink anchorable href={hrefOf(prevMonth)} current={currentOf(prevMonth)} data-testid="preset-prev-month">{t('reports.preset.prevMonth')}</PillLink>
    </div>
  );
}
