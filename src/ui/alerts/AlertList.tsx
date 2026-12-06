import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { AlertView } from '@/domain/alerts/types';
import { EmptyState } from '@/ui/kit/EmptyState';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { AlertCard, type AlertEmployee } from './AlertCard';

type Props = {
  items: readonly AlertView[];
  timeZone: string;
  currencySymbol: string;
  employees: AlertEmployee[];
  /** Адрес «Показать ещё» (курсор уже в нём). */
  moreHref: string | null;
};

/** Список тревог админа: карточки `AlertCard` без правок, на телефоне в один столбец, от 1024 px — в два; пустой список — одна фраза. */
export async function AlertList({ items, timeZone, currencySymbol, employees, moreHref }: Props) {
  const t = await getTranslations('alerts.filter');
  if (items.length === 0) return <EmptyState titleKey="alerts.empty" />;
  return (
    <>
      <div className="grid gap-3 lg:grid-cols-2">
        {items.map((alert) => <AlertCard key={alert.id} alert={alert} timeZone={timeZone} currencySymbol={currencySymbol} employees={employees} />)}
      </div>
      {moreHref && <Link href={moreHref} className={`${SECONDARY_BUTTON} mt-4 w-full`}>{t('more')}</Link>}
    </>
  );
}
