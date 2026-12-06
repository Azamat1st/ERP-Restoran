'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { OpenBatch } from '@/domain/production/types';
import { formatDateTime, formatMoney, formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { EmptyState } from '@/ui/kit/EmptyState';
import { batchKey } from './model';

type Props = { batches: OpenBatch[]; timeZone: string; currencySymbol: string; onPick: (batch: OpenBatch) => void };
type BatchText = { origin: string; left: string | null; price: string | null };

/** Подписи карточки партии: откуда и когда, сколько осталось, цена за кг (только ролям с деньгами товара — её отдаёт домен). */
export function useBatchText(timeZone: string, currencySymbol: string): (b: OpenBatch) => BatchText {
  const t = useTranslations('production.cutting');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  return (b) => ({
    origin: b.receiptId === null || b.receiptNumber === null || b.receivedAt === null ? t('noBatch')
      : t('batchLine', { number: b.receiptNumber, date: formatDateTime(b.receivedAt, { locale, timeZone }), supplier: b.supplierName ?? '—' }),
    left: b.remainingQty === null ? null : t('left', { qty: `${formatQty(b.remainingQty, locale)} ${tu('kg')}` }),
    price: b.unitCost === undefined || b.unitCost === null ? null : t('unitCost', { price: formatMoney(b.unitCost, { locale, symbol: currencySymbol }) }),
  });
}

/** Шаг 1 «Что разделываем» (решение 9): карточка на партию — нажимается целиком; пусто — «Партий нет — примите сырьё». */
export function BatchList({ batches, timeZone, currencySymbol, onPick }: Props) {
  const t = useTranslations('production.cutting');
  const textOf = useBatchText(timeZone, currencySymbol);
  if (batches.length === 0) return <EmptyState titleKey="production.cutting.empty" />;
  return (
    <section className="space-y-3">
      <h2 className="text-h2 font-semibold">{t('pickBatch')}</h2>
      <ul className="space-y-3">
        {batches.map((b) => {
          const text = textOf(b);
          return (
            <li key={batchKey(b)}>
              <button type="button" data-testid="cutting-batch" onClick={() => onPick(b)}
                className="flex min-h-row w-full items-center gap-3 rounded-card border border-line bg-white p-4 text-left text-ink">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-body font-semibold">{b.productName}</span>
                  <span className="text-small text-ink-muted">{text.origin}</span>
                  {text.price && <span className="text-small text-ink-muted">{text.price}</span>}
                </span>
                {text.left && <span className="shrink-0 text-body font-semibold tabular-nums">{text.left}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
