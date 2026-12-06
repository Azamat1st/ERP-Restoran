'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { OverdraftLine } from '@/domain/movement/types';
import { formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { TONE_CLASSES } from '@/ui/kit/tone';

/** Перерасход (§7): «По учёту 10 кг, отгружаете 12 — продолжить?» — без галочки отгрузка не уходит. */
export function OverdraftConfirm({ lines, confirmed, onChange }: { lines: OverdraftLine[]; confirmed: boolean; onChange: (v: boolean) => void }) {
  const t = useTranslations('movement');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  if (lines.length === 0) return null;
  return (
    <div role="alert" className={`space-y-2 rounded-card border p-3 ${TONE_CLASSES.warn}`}>
      {lines.map((l) => (
        <p key={l.productId} className="text-base">
          <span className="font-medium">{l.productName}: </span>
          {/* book = null — идёт подсчёт инвентаризации (D10): учёт скрыт, чисел нет */}
          {l.book === null
            ? t('ship.overdraftHidden')
            : t('ship.overdraftLine', { book: formatQty(l.book, locale), shipping: formatQty(l.shipping, locale), unit: tu(l.unit) })}
        </p>
      ))}
      <label className="flex min-h-12 items-center gap-3 text-base font-medium">
        <input type="checkbox" className="h-6 w-6" checked={confirmed} onChange={(e) => onChange(e.target.checked)} />
        {t('pick.overdraftConfirm')}
      </label>
    </div>
  );
}
