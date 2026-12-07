// Строка перевода в карточке сотрудника. Чистая функция: месяц перевода в тексте для людей — датой, а не «2026-12».
import { formatDate } from '@/i18n/format';

type Translate = (key: string, values?: Record<string, string>) => string;

export type TransferLineInput = { fromMonth: string; place: string; cancelled: boolean };

/** «с 01.12.2026 · Ресторан 1 · отменён»: перевод действует с 1-го числа месяца. */
export function transferLine(a: TransferLineInput, t: Translate): string {
  return `${t('card.from', { month: formatDate(`${a.fromMonth}-01`) })} · ${a.place}${a.cancelled ? ` · ${t('card.cancelled')}` : ''}`;
}
