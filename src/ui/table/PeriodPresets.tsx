import { getSettings } from '@/domain/catalog';
import { localDateIn, previousMonth, previousWeek } from '@/domain/platform/businessDay';
import { PeriodPresetLinks } from './PeriodPresetLinks';

/**
 * Кнопки «Прошлая неделя» / «Прошлый месяц» (R44) над отчётом с флагом `periodPresets`:
 * даты считает сервер от «сегодня» в поясе бизнеса, браузеру дат не нужно.
 */
export async function PeriodPresets({ now, filterId }: { now: Date; filterId: string }) {
  const settings = await getSettings();
  const today = localDateIn(now, settings.timezone);
  return <PeriodPresetLinks filterId={filterId} prevWeek={previousWeek(today)} prevMonth={previousMonth(today)} />;
}
