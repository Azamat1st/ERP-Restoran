'use client';

import { useTranslations } from 'next-intl';
import { OverflowMenu } from '@/ui/kit/OverflowMenu';

/** «⋯» над списком предложений: выгрузка в Excel — редкое действие, не кнопка в потоке (U-30). */
export function ExportMenu({ href }: { href: string }) {
  const t = useTranslations('network.suggestions');
  return <OverflowMenu items={[{ id: 'export', label: t('exportMenu'), icon: 'download', onSelect: () => window.location.assign(href) }]} />;
}
