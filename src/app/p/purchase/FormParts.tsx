'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { Location, Supplier } from '@/domain/catalog/types';
import type { Id, Locale } from '@/domain/platform/types';
import type { AdvanceSnapshot } from '@/domain/payables/advances/types';
import type { PurchaseWarnings } from '@/domain/purchasing/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { PhotoCapture, type CapturedPhoto } from '@/ui/files/PhotoCapture';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { SupplierPicker } from '@/ui/kit/SupplierPicker';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { legalEntityFor, MAX_PHOTOS, PHOTO_ROLES, type Header, type PhotoRole } from './model';
import { RestoredPhoto } from './RestoredPhoto';

export type Slot = { id: string; role: PhotoRole; photo: CapturedPhoto | null; restored?: boolean };   // restored — фото из черновика (таск 08)
const TOTAL_REASONS = ['otherWeight', 'pricePerBag', 'totalTypo'] as const;

export function SupplierSection(props: { suppliers: Supplier[]; recentIds: Id[]; supplierId: Id | null; canRepeat: boolean;
  onPick: (id: Id | null) => void; onCreate: (name: string) => void; onRepeat: () => void }) {
  const t = useTranslations('purchasing.ui.form');
  const chosen = props.suppliers.find((s) => s.id === props.supplierId);
  return (
    <section className="space-y-2">
      <h2 className="text-h2">{t('supplier')}</h2>
      {chosen ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-body font-semibold" data-testid="supplier">{chosen.name}</span>
          <button type="button" className={SECONDARY_BUTTON} onClick={() => props.onPick(null)}>{t('change')}</button>
          {props.canRepeat && <button type="button" className={SECONDARY_BUTTON} onClick={props.onRepeat}>{t('repeatLast')}</button>}
        </div>
      ) : (
        <SupplierPicker suppliers={props.suppliers.filter((s) => s.isActive)} recentIds={props.recentIds} onPick={(s) => props.onPick(s.id)} onCreateNew={props.onCreate} />
      )}
    </section>
  );
}

export function WhereSection(props: { order: boolean; header: Header; locations: Location[]; onChange: (h: Header) => void }) {
  const t = useTranslations('purchasing.ui.form');
  const { header: h, onChange } = props;
  return (
    <section className="space-y-3">
      <label className="block text-body font-medium">{t('to')}
        <select className={INPUT} value={h.toLocationId} onChange={(e) => onChange({ ...h, toLocationId: e.target.value })}>
          <option value="">{t('chooseTo')}</option>
          {props.locations.filter((l) => l.isActive).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      {props.order && (
        <>
          <label className="block text-body font-medium">{t('deliveryDate')}
            <input type="date" className={INPUT} value={h.deliveryDate} onChange={(e) => onChange({ ...h, deliveryDate: e.target.value })} />
          </label>
          <label className="block text-body font-medium">{t('deliveryNote')}
            <input className={INPUT} value={h.deliveryNote} placeholder={t('deliveryNoteHint')} onChange={(e) => onChange({ ...h, deliveryNote: e.target.value })} />
          </label>
        </>
      )}
    </section>
  );
}

/** Номер накладной, «Без чека», «Итого по чеку» и красная разница с частыми причинами (§8). */
export function ReceiptSection(props: { header: Header; total: PurchaseWarnings['total']; currencySymbol: string; onChange: (h: Header) => void }) {
  const t = useTranslations('purchasing');
  const locale = useLocale() as Locale;
  const { header: h, onChange, total } = props;
  const money = (k: number) => formatMoney(k, { locale, symbol: props.currencySymbol });
  return (
    <section className="space-y-3">
      <label className="block text-body font-medium">{t('ui.form.invoiceNumber')}
        <input className={INPUT} name="invoiceNumber" value={h.invoiceNumber} onChange={(e) => onChange({ ...h, invoiceNumber: e.target.value })} />
      </label>
      <label className="flex min-h-12 items-center gap-2 text-body">
        <input type="checkbox" className="h-6 w-6" checked={h.noReceipt} onChange={(e) => onChange({ ...h, noReceipt: e.target.checked })} />
        {t('ui.form.noReceipt')}
      </label>
      {h.noReceipt ? <p className="text-body text-ink-muted">{t('ui.form.noReceiptHint')}</p> : (
        <MoneyInput value={h.receiptTotal} name="receiptTotal" label={t('ui.form.receiptTotal')} currencySymbol={props.currencySymbol}
          onChange={(receiptTotal) => onChange({ ...h, receiptTotal })} />
      )}
      {total && total.matches && <p className="text-body font-semibold text-green-text">{t('warn.totalMatches')}</p>}
      {total && !total.matches && (
        <div className="space-y-2 rounded-control border border-line bg-white p-3 text-body text-red-text">
          <p className="font-semibold">{t('warn.totalDiff', { diff: money(Math.abs(total.diff)) })}</p>
          <div className="flex flex-wrap gap-2">
            {TOTAL_REASONS.map((r) => (
              <button key={r} type="button" className={SECONDARY_BUTTON} onClick={() => onChange({ ...h, totalMismatchReason: t(`ui.reason.${r}`) })}>{t(`ui.reason.${r}`)}</button>
            ))}
          </div>
          <input className={INPUT} aria-label={t('ui.form.mismatchReason')} value={h.totalMismatchReason} onChange={(e) => onChange({ ...h, totalMismatchReason: e.target.value })} />
        </div>
      )}
    </section>
  );
}

/** «Подотчёт / Долг», ИП (по умолчанию — ИП поставщика) и «В подотчёте останется» с временем снимка из bootstrap. */
export function PaymentSection(props: { header: Header; suppliers: Supplier[]; legalEntities: { id: Id; name: string }[]; advance: AdvanceSnapshot;
  left: number | null; currencySymbol: string; timeZone: string; onChange: (h: Header) => void }) {
  const t = useTranslations('advances.pay');
  const locale = useLocale() as Locale;
  const { header: h, onChange, left, advance } = props;
  const money = (k: number) => formatMoney(k, { locale, symbol: props.currencySymbol });
  const entity = legalEntityFor(h, props.suppliers) ?? '';
  return (
    <section className="space-y-3" data-testid="payment-section">
      <h2 className="text-h2">{t('title')}</h2>
      <div className="flex gap-2" role="group" aria-label={t('title')}>
        {(['advance', 'debt'] as const).map((m) => (
          <button key={m} type="button" aria-pressed={h.paymentMethod === m} data-testid={`pay-${m}`}
            className={`${SECONDARY_BUTTON} ${h.paymentMethod === m ? 'ring-2 ring-ink' : ''}`} onClick={() => onChange({ ...h, paymentMethod: m })}>{t(m)}</button>
        ))}
      </div>
      <label className="block text-body font-medium">{t('entity')}
        <select className={INPUT} value={entity} onChange={(e) => onChange({ ...h, legalEntityId: e.target.value || null })}>
          <option value="">{t('entityDefault')}</option>
          {props.legalEntities.map((le) => <option key={le.id} value={le.id}>{le.name}</option>)}
        </select>
      </label>
      {h.paymentMethod === 'advance' && advance === null && <p className="text-body text-ink-muted">{t('noAdvance')}</p>}
      {left !== null && advance && (
        <p className={`text-body font-semibold ${left < 0 ? 'text-red-text' : ''}`} data-testid="advance-left">
          {left < 0 ? t('short', { amount: money(-left) }) : t('left', { amount: money(left) })}
          <span className="font-normal text-ink-muted"> · {t('asOf', { at: formatDateTime(advance.asOf, { locale, timeZone: props.timeZone }) })}</span>
        </p>
      )}
    </section>
  );
}

/** Фото только камерой (§14): чек, накладная или товар на весах. */
export function PhotoSection(props: { slots: Slot[]; onChange: (slots: Slot[]) => void }) {
  const t = useTranslations('purchasing.ui.photo');
  const { slots, onChange } = props;
  const update = (id: string, patch: Partial<Slot>) => onChange(slots.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  return (
    <section className="space-y-3">
      <h2 className="text-h2">{t('title')}</h2>
      {slots.map((slot) => (
        <div key={slot.id} className="space-y-2 rounded-card bg-white p-4">
          <label className="block text-body font-medium">{t('role')}
            <select className={INPUT} value={slot.role} onChange={(e) => update(slot.id, { role: e.target.value as PhotoRole })}>
              {PHOTO_ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
            </select>
          </label>
          {slot.restored && slot.photo && <RestoredPhoto blob={slot.photo.blob} onRemove={() => update(slot.id, { photo: null, restored: false })} />}
          <PhotoCapture purpose={slot.role} mode="camera" onCaptured={(photo) => update(slot.id, { photo, restored: false })} onRemoved={() => update(slot.id, { photo: null, restored: false })} />
        </div>
      ))}
      {slots.length < MAX_PHOTOS && (
        <button type="button" className={SECONDARY_BUTTON} onClick={() => onChange([...slots, { id: crypto.randomUUID(), role: 'receipt', photo: null }])}>{t('add')}</button>
      )}
    </section>
  );
}
