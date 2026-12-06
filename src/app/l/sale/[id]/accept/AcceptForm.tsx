'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import type { SaleView } from '@/domain/sales/types';
import { formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { parseDecimal } from '@/ui/kit/numbers';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT } from '@/ui/kit/tone';
import { PhotoField } from '@/ui/receiving/PhotoField';
import { acceptSaleAction } from '../../actions';

const FORM_ID = 'sale-accept';

/** Принято покупателем по строкам (в базовой единице, не больше отгруженного), дата приёмки и фото подписанной накладной. */
export function AcceptForm({ sale }: { sale: SaleView }) {
  const t = useTranslations('sales.ui.accept');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  const router = useRouter();
  const [taken, setTaken] = useState<string[]>(() => sale.lines.map((l) => String(l.shipped)));
  const [acceptedOn, setAcceptedOn] = useState(sale.today);
  const [photoId, setPhotoId] = useState<Id | null>(null);
  const [clientCreatedAt] = useState(() => new Date().toISOString());
  const qtys = taken.map((text) => parseDecimal(text));

  const send = useCallback((idempotencyKey: string) => acceptSaleAction({ idempotencyKey, documentId: sale.id, expectedRevision: sale.revision,
    acceptedOn, lines: sale.lines.map((l, i) => ({ productId: l.productId, qty: qtys[i] ?? 0 })), photoFileId: photoId, clientCreatedAt }),
  [sale, acceptedOn, qtys, photoId, clientCreatedAt]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => router.push(`/doc/${sale.id}`) });
  const ready = photoId !== null && acceptedOn !== '' && qtys.every((q) => q !== null && q >= 0) && state.kind !== 'sending';

  return (
    <Screen titleKey="sales.ui.accept.title" backHref={`/doc/${sale.id}`}
      primaryAction={{ labelKey: 'sales.ui.accept.submit', form: FORM_ID, disabled: !ready }}>
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
        <p className="text-body text-ink-muted">{sale.customer.name}</p>
        <ul className="space-y-3">
          {sale.lines.map((l, i) => (
            <li key={l.productId} className="space-y-2 rounded-card border border-line bg-white p-3">
              <p className="text-h2 font-semibold">{l.productName}</p>
              <p className="text-body text-ink-muted">{t('shipped', { qty: `${formatQty(l.shipped, locale)} ${tu(l.unit)}` })}</p>
              <label className="block space-y-1">
                <span className="text-body font-medium">{t('taken')}, {tu(l.unit)}</span>
                <input name={`taken-${i}`} inputMode="decimal" value={taken[i]} className={INPUT} aria-invalid={Boolean(fieldError(`lines.${i}.qty`))}
                  onChange={(e) => setTaken(taken.map((v, j) => (j === i ? e.target.value : v)))} />
              </label>
              <FieldError messageKey={fieldError(`lines.${i}.qty`)} />
            </li>
          ))}
        </ul>
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('acceptedOn')}</span>
          <input type="date" name="acceptedOn" value={acceptedOn} min={sale.shippedOn} max={sale.today} className={INPUT}
            aria-invalid={Boolean(fieldError('acceptedOn'))} onChange={(e) => setAcceptedOn(e.target.value)} />
        </label>
        <FieldError messageKey={fieldError('acceptedOn')} />
        <PhotoField purpose="invoice" label={t('photo')} onUploaded={setPhotoId} onRemoved={() => setPhotoId(null)} />
        <FieldError messageKey={fieldError('photoFileId')} />
        <FormStatus state={state} onRetry={retry} />
      </form>
    </Screen>
  );
}
