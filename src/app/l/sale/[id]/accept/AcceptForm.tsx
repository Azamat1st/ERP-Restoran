'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import type { SaleView } from '@/domain/sales/types';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import type { QtyInputValue } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT } from '@/ui/kit/tone';
import { PhotoField } from '@/ui/receiving/PhotoField';
import { acceptSaleAction } from '../../actions';
import { TakenLine, takenInput, qtyValueOf } from '../../TakenLine';

const FORM_ID = 'sale-accept';

/** Принято покупателем по строкам (`QtyInput`: упаковка или базовая единица, не больше отгруженного), дата приёмки и фото накладной. */
export function AcceptForm({ sale }: { sale: SaleView }) {
  const t = useTranslations('sales.ui.accept');
  const router = useRouter();
  const [taken, setTaken] = useState<QtyInputValue[]>(() => sale.lines.map((l) => qtyValueOf(l.shipped)));
  const [acceptedOn, setAcceptedOn] = useState(sale.today);
  const [photoId, setPhotoId] = useState<Id | null>(null);
  const [clientCreatedAt] = useState(() => new Date().toISOString());
  const lines = sale.lines.map((l, i) => takenInput(l, taken[i]));

  const send = useCallback((idempotencyKey: string) => acceptSaleAction({ idempotencyKey, documentId: sale.id, expectedRevision: sale.revision,
    acceptedOn, lines: lines.map((l) => ({ ...l, qty: l.qty ?? 0 })), photoFileId: photoId, clientCreatedAt }),
  [sale, acceptedOn, lines, photoId, clientCreatedAt]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => router.push(`/doc/${sale.id}`) });
  const ready = photoId !== null && acceptedOn !== '' && lines.every((l) => l.qty !== null && l.qty >= 0) && state.kind !== 'sending';

  return (
    <Screen titleKey="sales.ui.accept.title" backHref={`/doc/${sale.id}`}
      primaryAction={{ labelKey: 'sales.ui.accept.submit', form: FORM_ID, disabled: !ready }}>
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
        <p className="text-body text-ink-muted">{sale.customer.name}</p>
        <ul className="space-y-3">
          {sale.lines.map((l, i) => (
            <TakenLine key={l.productId} line={l} index={i} value={taken[i]} labelKey="accept" errorKey={fieldError(`lines.${i}.qty`)}
              onChange={(value) => setTaken(taken.map((v, j) => (j === i ? value : v)))} />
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
