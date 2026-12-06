'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { Locale } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { PhotoCapture } from '@/ui/files/PhotoCapture';
import { uploadReceivingPhoto } from '@/ui/receiving/upload';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { createRequestAction } from './actions';
import { allocateAmount, type OpenInvoice } from './allocate';

type Option = { value: string; label: string };
type Props = { entities: Option[]; locations: Option[]; suppliers: Option[]; articles: Option[]; invoices: OpenInvoice[]; currencySymbol: string; lockedLocationId?: string | null };

const LABEL = 'mb-1 block text-body font-semibold text-ink';

/** Новая заявка на оплату (M-49): кому, сумма, ИП, точка, статья, счёт или накладная, срок. Неоплаченные накладные поставщика подставляют сумму. */
export function CreateRequestForm(props: Props) {
  const [generation, setGeneration] = useState(0);
  return (
    <div className="rounded-card bg-white p-4" data-testid="request-form">
      <FormBody key={generation} {...props} onSaved={() => setGeneration((g) => g + 1)} />
    </div>
  );
}

function FormBody({ entities, locations, suppliers, articles, invoices, currencySymbol, lockedLocationId, onSaved }: Props & { onSaved: () => void }) {
  const t = useTranslations('payRequests');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const none = { value: '', label: '—' };
  const [supplierId, setSupplierId] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [entityId, setEntityId] = useState(entities[0]?.value ?? '');
  const [locationId, setLocationId] = useState('');
  const [articleId, setArticleId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [amount, setAmount] = useState<number | null>(null);
  const [amountKey, setAmountKey] = useState(0);
  const [checked, setChecked] = useState<readonly string[]>([]);
  const [invoiceFileId, setInvoiceFileId] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const open = useMemo(() => invoices.filter((i) => i.supplierId === supplierId && (i.legalEntityId === null || i.legalEntityId === entityId)), [invoices, supplierId, entityId]);
  const money = (v: number) => formatMoney(v, { locale, symbol: currencySymbol });

  function setPicked(next: readonly string[]) {
    if (next.length === 0 && checked.length === 0) return; // ничего не отмечено — введённую вручную сумму не трогаем
    setChecked(next);
    const sum = open.filter((i) => next.includes(i.entryId)).reduce((s, i) => s + i.remaining, 0);
    setAmount(sum > 0 ? sum : null);
    setAmountKey((n) => n + 1);
  }
  const toggle = (id: string) => setPicked(checked.includes(id) ? checked.filter((x) => x !== id) : [...checked, id]);
  const chooseSupplier = (id: string) => { setSupplierId(id); setPicked([]); };
  const chooseEntity = (id: string) => { setEntityId(id); setPicked([]); };

  async function onCaptured(photo: Parameters<typeof uploadReceivingPhoto>[0]) {
    setPhotoError(null);
    const r = await uploadReceivingPhoto(photo, 'invoice', crypto.randomUUID()).catch(() => null);
    if (r && 'ok' in r && r.ok) setInvoiceFileId(r.data.fileId);
    else setPhotoError('errors.field.invalid');
  }

  const { state, submit, retry, fieldError } = useSubmit(async (idempotencyKey) => createRequestAction({
    idempotencyKey, supplierId: supplierId || null, payeeName: supplierId ? undefined : payeeName || undefined, amount: amount ?? 0, legalEntityId: entityId,
    locationId: lockedLocationId ?? (locationId || null), articleId: articleId || null, purpose, dueDate, invoiceFileId,
    allocations: allocateAmount(open.filter((i) => checked.includes(i.entryId)), amount ?? 0),
  }), { onDone: () => { router.refresh(); onSaved(); } });

  const hasExtras = articleId !== '' || dueDate !== '' || invoiceFileId !== null || ['articleId', 'dueDate', 'invoiceFileId'].some((f) => fieldError(f) !== null) || photoError !== null;
  const showMore = moreOpen || hasExtras;

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h2 className="text-h2">{t('new')}</h2>
      <FormStatus state={state} onRetry={retry} />
      <div>
        <label htmlFor="pr-supplier" className={LABEL}>{t('f.supplier')}</label>
        <select id="pr-supplier" className={INPUT} value={supplierId} onChange={(e) => chooseSupplier(e.target.value)}>{[none, ...suppliers].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        <FieldError messageKey={fieldError('supplierId')} />
      </div>
      {!supplierId && (
        <div>
          <label htmlFor="pr-payee" className={LABEL}>{t('f.payee')}</label>
          <input id="pr-payee" className={INPUT} autoComplete="off" value={payeeName} onChange={(e) => setPayeeName(e.target.value)} />
          <FieldError messageKey={fieldError('payeeName')} />
        </div>
      )}
      <div>
        <label htmlFor="pr-entity" className={LABEL}>{t('f.entity')}</label>
        <select id="pr-entity" className={INPUT} value={entityId} onChange={(e) => chooseEntity(e.target.value)}>{entities.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        <FieldError messageKey={fieldError('legalEntityId')} />
      </div>
      {supplierId && (
        <fieldset className="space-y-1" data-testid="request-invoices">
          <legend className={LABEL}>{t('f.invoices')}</legend>
          {open.length === 0 && <p className="text-small text-ink-muted">{t('invoicesEmpty')}</p>}
          {open.map((i) => (
            <label key={i.entryId} className="flex min-h-tap items-center gap-3 text-body text-ink">
              <input type="checkbox" className="size-6 shrink-0" checked={checked.includes(i.entryId)} onChange={() => toggle(i.entryId)} />
              <span className="min-w-0">{t('invoiceItem', { number: i.invoiceNumber ?? t('invoiceNoNumber'), date: formatDate(i.businessDate), amount: money(i.remaining) })}</span>
            </label>
          ))}
          {open.length > 0 && <p className="text-small text-ink-muted">{t('invoicesHint')}</p>}
        </fieldset>
      )}
      <label className="block">
        <span className={LABEL}>{t('f.amount')}</span>
        <MoneyInput key={amountKey} value={amount} onChange={setAmount} currencySymbol={currencySymbol} errorKey={fieldError('amount')} />
      </label>
      {!lockedLocationId && (
        <div>
          <label htmlFor="pr-location" className={LABEL}>{t('f.location')}</label>
          <select id="pr-location" className={INPUT} value={locationId} onChange={(e) => setLocationId(e.target.value)}>{[none, ...locations].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          <FieldError messageKey={fieldError('locationId')} />
        </div>
      )}
      <div>
        <label htmlFor="pr-purpose" className={LABEL}>{t('f.purpose')}</label>
        <input id="pr-purpose" className={INPUT} autoComplete="off" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        <FieldError messageKey={fieldError('purpose')} />
      </div>
      {/* Необязательное — под «Ещё» (balash-ui): статья, срок, снимок накладной; заполненное или с ошибкой раскрыто само, поля не пропадают. */}
      <button type="button" aria-expanded={showMore} disabled={hasExtras} onClick={() => setMoreOpen((v) => !v)} className={SECONDARY_BUTTON}>{t('f.more')}</button>
      <div className={showMore ? 'space-y-3' : 'hidden'}>
      <div>
        <label htmlFor="pr-article" className={LABEL}>{t('f.article')}</label>
        <select id="pr-article" className={INPUT} value={articleId} onChange={(e) => setArticleId(e.target.value)}>{[none, ...articles].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        <FieldError messageKey={fieldError('articleId')} />
      </div>
      <div>
        <label htmlFor="pr-due" className={LABEL}>{t('f.dueDate')}</label>
        <input id="pr-due" type="date" className={INPUT} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        <FieldError messageKey={fieldError('dueDate')} />
      </div>
      <div>
        <p className={LABEL}>{t('f.invoicePhoto')}</p>
        <PhotoCapture purpose="invoice" mode="any" onCaptured={(p) => void onCaptured(p)} onRemoved={() => setInvoiceFileId(null)} />
        <FieldError messageKey={photoError ?? fieldError('invoiceFileId')} />
      </div>
      </div>
      <button type="submit" disabled={state.kind === 'sending'} className={PRIMARY_BUTTON}>{t('create')}</button>
    </form>
  );
}
