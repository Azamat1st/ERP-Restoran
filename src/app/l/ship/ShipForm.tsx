'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { type CarrierInput, type OverdraftLine, PHOTO_REQUIRED_REASONS, RETURN_REASONS, type ReturnReason, type ShipKind,
  type ShipResult } from '@/domain/movement/types';
import type { BaseUnit, DomainError, Id } from '@/domain/platform/types';
import { formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { DraftPrompt } from '@/ui/kit/DraftPrompt';
import { draftKey, drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { QtyInput, type QtyInputValue } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { PhotoField } from '@/ui/receiving/PhotoField';
import { CarrierStep } from '../_ship/CarrierStep';
import { baseQtyOf, linesSummary, overdraftOf } from '../_ship/model';
import { OverdraftConfirm } from '../_ship/OverdraftConfirm';
import { Shipped } from '../_ship/Shipped';
import { shipAction } from '../actions';
import { AddProduct, qtyFields, useDraftSave } from '../receive/lines';
import type { SheetProduct } from '../receive/products';

const FORM_ID = 'ship';
type Ref = { id: Id; name: string };
type Line = { key: string; product: SheetProduct; qty: QtyInputValue };
type Draft = { to: Id | null; lines: Line[]; reasonCode: ReturnReason | null; reasonText: string };
type Step = 'form' | 'carrier' | 'done';
const isDraft = (v: unknown): v is Draft => Boolean(v) && Array.isArray((v as Draft).lines)
  && (v as Draft).lines.every((l) => typeof l?.product?.id === 'string' && typeof l?.qty?.text === 'string');

type Props = { kind: ShipKind; targets: Ref[]; products: SheetProduct[]; workers: { id: Id; fullName: string }[]; timeZone: string };

/** Форма отгрузки без заявки (причина от 3 символов → тревога) или возврата на склад (код причины, фото при порче и браке). */
export function ShipForm({ kind, targets, products, workers, timeZone }: Props) {
  const t = useTranslations('movement');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  const key = draftKey('/l/ship', kind);
  const isReturn = kind === 'return';
  const [form, setForm] = useState<Draft>({ to: targets.length === 1 ? targets[0].id : null, lines: [], reasonCode: null, reasonText: '' });
  const [dirty, setDirty] = useState(false);
  const [photoId, setPhotoId] = useState<Id | null>(null);
  const [step, setStep] = useState<Step>('form');
  const [over, setOver] = useState<OverdraftLine[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [refused, setRefused] = useState<DomainError | null>(null);
  const [done, setDone] = useState<ShipResult | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [clientCreatedAt] = useState(() => new Date().toISOString());
  useDraftSave(key, form, dirty);
  const change = (patch: Partial<Draft>) => { setDirty(true); setOver([]); setConfirmed(false); setForm((f) => ({ ...f, ...patch })); };
  const fieldError = (f: string) => refused?.fields?.[f] ?? null;

  const send = useCallback((carrier: CarrierInput) => shipAction({ idempotencyKey, kind, requestId: null, toLocationId: form.to ?? '',
    lines: form.lines.map((l) => { const q = qtyFields(l.product, l.qty); return { productId: l.product.id, ...q, qty: q.qty ?? 0 }; }),
    reasonCode: isReturn ? form.reasonCode : null, reasonText: form.reasonText.trim() || null, photoIds: photoId ? [photoId] : [], carrier,
    overdraftConfirmed: confirmed, clientCreatedAt }), [idempotencyKey, kind, form, isReturn, photoId, confirmed, clientCreatedAt]);
  const onRefused = (error: DomainError) => {
    const lines = overdraftOf(error);
    setOver(lines ?? []);
    setConfirmed(false);
    setRefused(lines ? null : error);
    setStep('form');
  };
  const onDone = (data: ShipResult) => { drafts.clear(key); setDone(data); setStep('done'); };
  const summary = linesSummary(form.lines.map((l) => ({ name: l.product.name, qty: baseQtyOf(l.product, l.qty), unit: l.product.baseUnit })),
    (n) => formatQty(n, locale), (u: BaseUnit) => tu(u));
  const photoNeeded = isReturn && form.reasonCode !== null && PHOTO_REQUIRED_REASONS.includes(form.reasonCode);
  const ready = form.to !== null && form.lines.length > 0 && (over.length === 0 || confirmed)
    && (isReturn ? form.reasonCode !== null && (!photoNeeded || photoId !== null) : form.reasonText.trim().length >= 3);

  return (
    <Screen titleKey={isReturn ? 'movement.ship.titleReturn' : 'movement.ship.titleWithout'} backHref={step === 'form' ? '/l' : undefined}
      primaryAction={step === 'form' ? { labelKey: 'movement.pick.next', form: FORM_ID, disabled: !ready } : undefined}>
      {step === 'done' && done && <Shipped result={done} />}
      {step === 'carrier' && <CarrierStep workers={workers} summary={summary} timeZone={timeZone} send={send} onDone={onDone} onRefused={onRefused}
        onBack={() => setStep('form')} />}
      {step === 'form' && (
        <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) { setRefused(null); setStep('carrier'); } }}>
          <DraftPrompt<unknown> draftKey={key} onRestore={(v) => { if (isDraft(v)) setForm(v); }} onDiscard={() => undefined} />
          {targets.length === 0 && <p className="text-base text-gray-600">{t('ship.noDestination')}</p>}
          <label className="block space-y-1">
            <span className="text-base font-medium">{t('ship.to')}</span>
            <select name="to" value={form.to ?? ''} className={INPUT} aria-invalid={Boolean(fieldError('toLocationId'))} onChange={(e) => change({ to: e.target.value || null })}>
              <option value="" />
              {targets.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <FieldError messageKey={fieldError('toLocationId')} />
          <ul className="space-y-3">
            {form.lines.map((l, i) => (
              <li key={l.key} className="space-y-2 rounded-xl border border-gray-200 bg-white p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-lg font-semibold">{l.product.name}</p>
                  <button type="button" className={SECONDARY_BUTTON} onClick={() => change({ lines: form.lines.filter((x) => x.key !== l.key) })}>{t('request.remove')}</button>
                </div>
                <QtyInput name={`qty-${i}`} product={l.product} value={l.qty} errorKey={fieldError(`lines.${i}.qty`)}
                  onChange={(qty) => change({ lines: form.lines.map((x) => (x.key === l.key ? { ...x, qty } : x)) })} />
              </li>
            ))}
          </ul>
          <AddProduct products={products} onPick={(product) => change({ lines: [...form.lines, { key: crypto.randomUUID(), product, qty: { text: '', unit: null } }] })} />
          {isReturn && (
            <fieldset className="space-y-2">
              <legend className="text-base font-medium">{t('ship.reasonCode')}</legend>
              <div className="grid grid-cols-2 gap-2">
                {RETURN_REASONS.map((code) => (
                  <button key={code} type="button" aria-pressed={form.reasonCode === code} onClick={() => change({ reasonCode: code })}
                    className={`${SECONDARY_BUTTON} ${form.reasonCode === code ? 'border-gray-900 bg-gray-900 text-white' : ''}`}>{t(`ship.reasonCodes.${code}`)}</button>
                ))}
              </div>
              <FieldError messageKey={fieldError('reasonCode')} />
            </fieldset>
          )}
          {(!isReturn || form.reasonCode === 'other') && (
            <label className="block space-y-1">
              <span className="text-base font-medium">{isReturn ? t('ship.reasonText') : t('ship.reason')}</span>
              <input name="reasonText" value={form.reasonText} maxLength={500} className={INPUT} aria-invalid={Boolean(fieldError('reasonText'))}
                onChange={(e) => change({ reasonText: e.target.value })} />
            </label>
          )}
          <FieldError messageKey={fieldError('reasonText')} />
          {isReturn && <PhotoField purpose="damage" label={t('ship.photo')} onUploaded={setPhotoId} onRemoved={() => setPhotoId(null)} />}
          <FieldError messageKey={fieldError('photoIds')} />
          <OverdraftConfirm lines={over} confirmed={confirmed} onChange={setConfirmed} />
          {refused && !Object.keys(refused.fields ?? {}).length && <FieldError messageKey={refused.messageKey} />}
        </form>
      )}
    </Screen>
  );
}
