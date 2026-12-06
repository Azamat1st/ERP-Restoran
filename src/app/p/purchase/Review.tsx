'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo } from 'react';
import type { Product } from '@/domain/catalog/types';
import type { Id, Locale } from '@/domain/platform/types';
import type { PurchaseWarnings } from '@/domain/purchasing/types';
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/i18n/format';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import type { Slot } from './FormParts';
import { baseQtyOf, formatDay, sumOf, type Header, type Kind, type Line } from './model';

type Props = { kind: Kind; header: Header; lines: Line[]; products: Record<Id, Product>; supplierName: string; toName: string;
  photos: Slot[]; warnings: PurchaseWarnings; duplicate: PurchaseWarnings['duplicate']; currencySymbol: string; timeZone: string;
  busy: boolean; errors: string[]; editing: boolean; reason: string; onReason: (reason: string) => void; onBack: () => void };

function Thumb({ blob }: { blob: Blob }) {
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  // eslint-disable-next-line @next/next/no-img-element -- локальный снимок до отправки
  return <img src={url} alt="" className="h-20 w-20 rounded-control object-cover" />;
}

/** Экран проверки крупным шрифтом (§8): строки «82 кг × 542 ₽ = 44 444 ₽», итого и сверка с чеком, кто, куда, фото со временем. */
export function Review(p: Props) {
  const t = useTranslations('purchasing');
  const tc = useTranslations('common');
  const locale = useLocale() as Locale;
  const money = (k: number) => formatMoney(k, { locale, symbol: p.currencySymbol });
  const linesSum = p.lines.reduce((s, l) => s + (sumOf(p.products[l.productId], l) ?? 0), 0);
  const self = p.kind === 'self';
  return (
    <div className="space-y-5 text-h2" data-testid="review">
      <h2 className="text-h1">{t(self ? (p.header.noReceipt ? 'ui.review.act' : 'ui.review.title') : 'ui.review.orderTitle')}</h2>
      <p>{p.supplierName} → {p.toName}</p>
      {!self && <p>{t('ui.review.delivery', { date: formatDate(p.header.deliveryDate), note: p.header.deliveryNote || '—' })}</p>}
      <ul className="space-y-2">
        {p.lines.map((l) => {
          const product = p.products[l.productId];
          const sum = sumOf(product, l);
          const qty = `${formatQty(baseQtyOf(product, l), locale)} ${product ? tc(`unit.${product.baseUnit}`) : ''}`;
          return <li key={l.key}><span className="font-semibold">{product?.name}</span>: {qty}{l.price !== null ? ` × ${money(l.price)} = ${money(sum ?? 0)}` : ''}</li>;
        })}
      </ul>
      {(self || linesSum > 0) && <p className="font-bold">{t('ui.review.total', { sum: money(linesSum) })}</p>}
      {p.warnings.total && (p.warnings.total.matches
        ? <p className="font-semibold text-green-text">{t('ui.review.receipt', { sum: money(p.warnings.total.receiptTotal) })} — {t('warn.totalMatches')}</p>
        : <p className="font-semibold text-red-text">{t('warn.totalDiff', { diff: money(Math.abs(p.warnings.total.diff)) })}</p>)}
      {p.duplicate && <p className="rounded-control bg-peach p-3 text-peach-text">{t('warn.duplicate', { number: p.duplicate.number, date: formatDay(p.duplicate.date) })}</p>}
      {p.photos.length > 0 && (
        <ul className="flex flex-wrap gap-3">
          {p.photos.map((s) => {
            const at = s.photo?.exifTakenAt ?? s.photo?.fileModifiedAt ?? null;
            return (
              <li key={s.id} className="text-body">
                {s.photo && <Thumb blob={s.photo.blob} />}
                <span className="block">{t(`ui.photo.roles.${s.role}`)}</span>
                <span className="block text-ink-muted">{at ? formatDateTime(at, { locale, timeZone: p.timeZone }) : t('ui.photo.timeUnknown')}</span>
              </li>
            );
          })}
        </ul>
      )}
      {p.editing && (
        <label className="block text-body font-medium">{t('ui.edit.reason')}
          <input className={INPUT} value={p.reason} onChange={(e) => p.onReason(e.target.value)} />
        </label>
      )}
      {p.errors.length > 0 && <ul role="alert" className="text-body text-red-text">{p.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      <button type="button" className={SECONDARY_BUTTON} onClick={p.onBack} disabled={p.busy}>{t('ui.review.back')}</button>
    </div>
  );
}
