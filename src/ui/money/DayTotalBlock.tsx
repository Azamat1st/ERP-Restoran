import { useTranslations } from 'next-intl';

/** Итог дня Маркета (R17): «Итог дня: наличные · карта» — без пересчётов и подписей. Суммы приходят уже в формате экрана. */
export function DayTotalBlock({ cash, card }: { cash: string; card: string }) {
  const t = useTranslations('cash.dayTotal');
  return (
    <div className="space-y-1" data-testid="day-total-block">
      <p className="text-small font-semibold text-ink-muted">{t('blockTitle')}</p>
      <p className="text-body font-semibold tabular-nums">{t('cash')}: {cash} · {t('card')}: {card}</p>
    </div>
  );
}
