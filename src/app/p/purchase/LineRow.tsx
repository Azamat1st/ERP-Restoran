'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { Product } from '@/domain/catalog/types';
import type { Locale } from '@/domain/platform/types';
import type { PurchaseWarnings } from '@/domain/purchasing/types';
import { formatMoney } from '@/i18n/format';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { QtyInput } from '@/ui/kit/QtyInput';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { sumOf, type Line } from './model';

type Props = { index: number; line: Line; product: Product | undefined; warning: PurchaseWarnings['lines'][number] | undefined;
  currencySymbol: string; onChange: (line: Line) => void; onRemove: () => void };

/** Строка закупки: количество с упаковкой, цена за базовую единицу, сумма; жёлтые и красные подсказки проверок (§8). */
export function LineRow({ index, line, product, warning, currencySymbol, onChange, onRemove }: Props) {
  const t = useTranslations('purchasing');
  const tc = useTranslations('common');
  const locale = useLocale() as Locale;
  const money = (k: number) => formatMoney(k, { locale, symbol: currencySymbol });
  const unit = product ? tc(`unit.${product.baseUnit}`) : '';
  const sum = sumOf(product, line);
  if (!product) return null;
  return (
    <li className="space-y-2 rounded-xl border border-gray-200 bg-white p-3" data-testid={`line-${index}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-base font-semibold">{product.name}{product.needsReview ? ` · ${t('ui.form.needsReview')}` : ''}</span>
        <button type="button" className={SECONDARY_BUTTON} onClick={onRemove}>{t('ui.form.removeLine')}</button>
      </div>
      <QtyInput product={product} value={line.qty} name={`qty-${index}`} label={t('ui.form.qty')} onChange={(qty) => onChange({ ...line, qty })} />
      <MoneyInput value={line.price} name={`price-${index}`} currencySymbol={currencySymbol} label={t('ui.form.pricePer', { unit })}
        onChange={(price) => onChange({ ...line, price, priceConfirmed: false })} />
      {sum !== null && <p className="text-base">{t('ui.form.lineSum', { sum: money(sum) })}</p>}
      {warning?.priceGrowth && (
        <p className="rounded-lg bg-amber-100 p-2 text-base text-amber-900">
          {t('warn.priceGrowth', { pct: warning.priceGrowth.pct, price: money(warning.priceGrowth.lastPrice ?? warning.priceGrowth.avgPrice ?? 0) })}
        </p>
      )}
      {warning?.priceSanity && (
        <div className="rounded-lg bg-amber-100 p-2 text-base text-amber-900">
          <p>{t('warn.priceSanity', { price: money(warning.priceSanity.usualPrice), unit })}</p>
          <label className="flex min-h-12 items-center gap-2">
            <input type="checkbox" className="h-6 w-6" checked={line.priceConfirmed} onChange={(e) => onChange({ ...line, priceConfirmed: e.target.checked })} />
            {t('warn.priceCorrect')}
          </label>
        </div>
      )}
      {warning?.overTask && (
        <label className="block rounded-lg bg-amber-100 p-2 text-base text-amber-900">
          {t('warn.overTask', { pct: warning.overTask.pct })}
          <input className={INPUT} value={line.overTaskReason} onChange={(e) => onChange({ ...line, overTaskReason: e.target.value })} />
        </label>
      )}
    </li>
  );
}
