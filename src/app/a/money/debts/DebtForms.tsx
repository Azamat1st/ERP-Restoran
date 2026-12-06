'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { DebtPaymentResult } from '@/domain/payables';
import type { Money } from '@/domain/platform/types';
import { PhotoCapture, type CapturedPhoto } from '@/ui/files/PhotoCapture';
import { uploadReceivingPhoto } from '@/ui/receiving/upload';
import { FormStatus } from '@/ui/kit/FormStatus';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON } from '@/ui/kit/tone';
import { paySupplierAction, paySupplierFromAdvanceAction, postOpeningDebtAction } from './actions';

type Option = { id: string; label: string };
type InvoiceOption = { id: string; label: string; remaining: Money; legalEntityId: string | null };

/** Оплата поставщику из главной кассы: либо суммы по накладным, либо одна общая сумма (старые накладные первыми, M.3.5). */
export function PayDebtForm({ supplierId, supplierName, invoices, entities, currencySymbol }: { supplierId: string; supplierName: string; invoices: InvoiceOption[]; entities: Option[]; currencySymbol: string }) {
  const t = useTranslations('debts.pay');
  const router = useRouter();
  const [entityId, setEntity] = useState(invoices.find((i) => i.legalEntityId)?.legalEntityId ?? '');
  const [total, setTotal] = useState<Money | null>(null);
  const [perInvoice, setPerInvoice] = useState<Record<string, Money | null>>({});
  const allocations = Object.entries(perInvoice).flatMap(([invoiceEntryId, amount]) => (amount ? [{ invoiceEntryId, amount }] : []));
  const allocated = allocations.reduce((sum, a) => sum + a.amount, 0);
  const amount = Math.max(total ?? 0, allocated);
  const [photo, setPhoto] = useState<{ photo: CapturedPhoto; key: string } | null>(null);
  const uploaded = useRef<{ key: string; fileId: string } | null>(null);
  const send = useSubmit<DebtPaymentResult>(async (idempotencyKey) => {
    if (!photo) return { ok: false, error: { code: 'VALIDATION', messageKey: 'debts.err.invoicePhotoRequired' } } as const;
    if (uploaded.current?.key !== photo.key) {
      const up = await uploadReceivingPhoto(photo.photo, 'invoice', photo.key);
      if (!up.ok) return up;
      uploaded.current = { key: photo.key, fileId: up.data.fileId };
    }
    return paySupplierAction({ idempotencyKey, supplierId, legalEntityId: entityId, amount, invoiceFileId: uploaded.current.fileId,
      allocations: allocations.length > 0 ? allocations : undefined });
  }, { onDone: () => router.refresh() });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="debt-pay-form" data-supplier={supplierName} onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h3 className="text-body font-semibold">{t('title', { supplier: supplierName })}</h3>
      <label className="block text-small font-semibold text-ink">{t('entity')}
        <select name="entity" value={entityId} onChange={(e) => setEntity(e.target.value)} className={`${INPUT} mt-1`}>
          <option value="" />
          {entities.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      {invoices.map((i) => (
        <MoneyInput key={i.id} label={i.label} name={`inv-${i.id}`} value={null} currencySymbol={currencySymbol} onChange={(v) => setPerInvoice((p) => ({ ...p, [i.id]: v }))} />
      ))}
      <MoneyInput label={t('total')} name="total" value={null} currencySymbol={currencySymbol} onChange={setTotal} />
      <div className="space-y-1">
        <p className="text-small font-semibold text-ink">{t('invoicePhoto')}</p>
        <PhotoCapture purpose="invoice" mode="any" onCaptured={(p) => setPhoto({ photo: p, key: crypto.randomUUID() })} onRemoved={() => setPhoto(null)} />
      </div>
      <FormStatus state={send.state} onRetry={send.retry} />
      {send.state.kind === 'done' ? <p className="text-body font-semibold" data-testid={send.state.data.status === 'done' ? 'debt-paid' : 'debt-awaiting'}>
        {send.state.data.status === 'done' ? t('paid') : t('awaitingApproval')}</p>
        : <button type="submit" className={PRIMARY_BUTTON} disabled={amount <= 0 || !entityId || !photo || send.state.kind === 'sending'}>{t('submit')}</button>}
    </form>
  );
}

/** Начальный остаток долга поставщику по накладной (M-8): повтор ключа не задваивает. */
export function OpeningDebtForm({ suppliers, entities, currencySymbol }: { suppliers: Option[]; entities: Option[]; currencySymbol: string }) {
  const t = useTranslations('debts.opening');
  const router = useRouter();
  const [supplierId, setSupplier] = useState('');
  const [entityId, setEntity] = useState('');
  const [amount, setAmount] = useState<Money | null>(null);
  const [invoiceNumber, setNumber] = useState('');
  const [dueDate, setDue] = useState('');
  const send = useSubmit<unknown>((idempotencyKey) => postOpeningDebtAction({ idempotencyKey, supplierId, legalEntityId: entityId || null, amount: amount ?? 0,
    invoiceNumber: invoiceNumber.trim() || undefined, dueDate: dueDate || undefined }), { onDone: () => router.refresh() });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="debt-opening-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('title')}</h2>
      <label className="block text-small font-semibold text-ink">{t('supplier')}
        <select name="supplier" value={supplierId} onChange={(e) => setSupplier(e.target.value)} className={`${INPUT} mt-1`}>
          <option value="" />
          {suppliers.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <label className="block text-small font-semibold text-ink">{t('entity')}
        <select name="openingEntity" value={entityId} onChange={(e) => setEntity(e.target.value)} className={`${INPUT} mt-1`}>
          <option value="" />
          {entities.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <label className="block text-small font-semibold text-ink">{t('invoiceNumber')}
        <input name="invoiceNumber" value={invoiceNumber} maxLength={100} onChange={(e) => setNumber(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <label className="block text-small font-semibold text-ink">{t('dueDate')}
        <input name="dueDate" type="date" value={dueDate} onChange={(e) => setDue(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <MoneyInput label={t('amount')} name="openingAmount" value={null} onChange={setAmount} currencySymbol={currencySymbol} />
      <FormStatus state={send.state} onRetry={send.retry} />
      {send.state.kind === 'done' ? <p className="text-body font-semibold" data-testid="debt-opening-done">{t('done')}</p>
        : <button type="submit" className={PRIMARY_BUTTON} disabled={!amount || !supplierId || send.state.kind === 'sending'}>{t('submit')}</button>}
    </form>
  );
}

/** Оплата долга из подотчёта закупщика (M-46): закупщик заплатил поставщику своими деньгами, гл. бухгалтер отмечает это здесь. */
export function PayFromAdvanceForm({ supplierId, supplierName, invoices, entities, purchasers, currencySymbol }: { supplierId: string; supplierName: string; invoices: InvoiceOption[];
  entities: Option[]; purchasers: Option[]; currencySymbol: string }) {
  const t = useTranslations('debts.advancePay');
  const router = useRouter();
  const [purchaserId, setPurchaser] = useState('');
  const [entityId, setEntity] = useState(invoices.find((i) => i.legalEntityId)?.legalEntityId ?? '');
  const [amount, setAmount] = useState<Money | null>(null);
  const [invoiceId, setInvoice] = useState('');
  const send = useSubmit<DebtPaymentResult>((idempotencyKey) => paySupplierFromAdvanceAction({ idempotencyKey, purchaserUserId: purchaserId, supplierId, legalEntityId: entityId,
    amount: amount ?? 0, invoiceIds: invoiceId ? [invoiceId] : undefined }), { onDone: () => router.refresh() });
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="debt-advance-form" data-supplier={supplierName} onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h3 className="text-body font-semibold">{t('title', { supplier: supplierName })}</h3>
      <label className="block text-small font-semibold text-ink">{t('purchaser')}
        <select name="advancePurchaser" value={purchaserId} onChange={(e) => setPurchaser(e.target.value)} className={`${INPUT} mt-1`}>
          <option value="" />
          {purchasers.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <label className="block text-small font-semibold text-ink">{t('entity')}
        <select name="advanceEntity" value={entityId} onChange={(e) => setEntity(e.target.value)} className={`${INPUT} mt-1`}>
          <option value="" />
          {entities.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <label className="block text-small font-semibold text-ink">{t('invoice')}
        <select name="advanceInvoice" value={invoiceId} onChange={(e) => setInvoice(e.target.value)} className={`${INPUT} mt-1`}>
          <option value="">{t('oldestFirst')}</option>
          {invoices.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      <MoneyInput label={t('amount')} name="advanceAmount" value={null} currencySymbol={currencySymbol} onChange={setAmount} />
      <FormStatus state={send.state} onRetry={send.retry} />
      {send.state.kind === 'done' ? <p className="text-body font-semibold" data-testid="debt-advance-paid">{t('paid')}</p>
        : <button type="submit" className={PRIMARY_BUTTON} disabled={!amount || !purchaserId || !entityId || send.state.kind === 'sending'}>{t('submit')}</button>}
    </form>
  );
}
