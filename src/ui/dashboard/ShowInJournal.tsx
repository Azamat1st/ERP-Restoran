import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { journalHref } from './links';

/** Кнопка только для админа — решает вызывающий экран. */
export function ShowInJournal({ locationId, at, timeZone }: { locationId: string; at: string; timeZone: string }) {
  const t = useTranslations();
  return <Link href={journalHref(locationId, at, timeZone)} className={SECONDARY_BUTTON}>{t('dashboard.showInJournal')}</Link>;
}
