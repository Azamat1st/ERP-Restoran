'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { CuttingFigures } from '@/domain/production/types';
import { formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { Tag } from '@/ui/kit/Tag';
import { signedNumber } from '@/ui/production/format';

/**
 * Живая сводка разделки (решение 9): получено, отход, норма отхода, отклонение. Отклонение выше допуска — красный тег (так же
 * поднимется тревога учредителю), в пределах — зелёный. Нормы у частей не заданы — «Нормы не заданы», без отклонения.
 */
export function CuttingTotals({ figures, tolerancePct }: { figures: CuttingFigures; tolerancePct: number }) {
  const t = useTranslations('production.cutting');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  const num = (v: number) => formatQty(v, locale);
  const kg = (v: number) => `${num(v)} ${tu('kg')}`;
  const over = figures.deviation !== null && figures.deviation > tolerancePct;
  const rows: Array<[string, ReactNode]> = [
    [t('got'), kg(figures.partsQty)],
    [t('waste'), `${kg(figures.wasteQty)} (${num(figures.wastePct)} %)`],
    [t('normWaste'), figures.normWastePct === null ? t('noNorms') : `${num(figures.normWastePct)} %`],
    ...(figures.deviation === null ? [] : [[t('deviation'),
      <Tag key="deviation" tone={over ? 'bad' : 'ok'}>{t('points', { value: signedNumber(figures.deviation, num) })}</Tag>] as [string, ReactNode]]),
  ];
  return (
    <dl className="space-y-2 rounded-card border border-line bg-white p-4" data-testid="cutting-totals">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-3">
          <dt className="text-body text-ink-muted">{label}</dt>
          <dd className="text-body font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
