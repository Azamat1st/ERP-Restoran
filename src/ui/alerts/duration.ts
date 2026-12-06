type Translate = (key: string, values: { days?: number; hours?: number; minutes?: number }) => string;

const DAY_MINUTES = 1440;
const HOUR_MINUTES = 60;

/** Сколько тревога открыта: «45 мин», «3 ч 20 мин», «2 дн 4 ч» — минуты в тысячах читать нельзя. */
export function durationText(totalMinutes: number, t: Translate): string {
  const total = Math.max(0, Math.round(totalMinutes));
  if (total >= DAY_MINUTES) return t('alerts.card.durationDays', { days: Math.floor(total / DAY_MINUTES), hours: Math.floor((total % DAY_MINUTES) / HOUR_MINUTES) });
  if (total >= HOUR_MINUTES) return t('alerts.card.durationHours', { hours: Math.floor(total / HOUR_MINUTES), minutes: total % HOUR_MINUTES });
  return t('alerts.card.durationMinutes', { minutes: total });
}
