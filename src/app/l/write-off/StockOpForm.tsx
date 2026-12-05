'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { type PostedResult, SUPPLIER_RETURN_REASONS, type SupplierPurchaseRef, type SupplierReturnReason, WRITE_OFF_REASONS,
  type WriteOffReason } from '@/domain/movement/types';
import type { Id } from '@/domain/platform/types';
import { resolveLocale } from '@/i18n/locale';
import { DraftPrompt } from '@/ui/kit/DraftPrompt';
import { draftKey, drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Screen } from '@/ui/kit/Screen';
import { type ActionResponse, useSubmit } from '@/ui/kit/submit';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { PhotoField } from '@/ui/receiving/PhotoField';
import { overdraftOf } from '../_ship/model';
import { OverdraftConfirm } from '../_ship/OverdraftConfirm';
import { isOpLines, LinesField, type OpLine, toQtyLine } from '../issue/lines';
import { Posted } from '../issue/Posted';
import { outputAction } from '../output/actions';
import { useDraftSave } from '../receive/lines';
import type { SheetProduct } from '../receive/products';
import { supplierPurchasesAction, supplierReturnAction } from '../supplier-return/actions';
import { writeOffAction } from './actions';

export type StockOpKind = 'output' | 'writeOff' | 'supplierReturn';
type Ref = { id: Id; name: string };
type Draft = { lines: OpLine[]; reasonCode: string | null; reasonText: string; supplierId: Id | null; purchaseId: Id | null; photoId: Id | null };
const FORM_ID = 'stock-op';
const EMPTY: Draft = { lines: [], reasonCode: null, reasonText: '', supplierId: null, purchaseId: null, photoId: null };
const ROUTE: Record<StockOpKind, string> = { output: '/l/output', writeOff: '/l/write-off', supplierReturn: '/l/supplier-return' };
const REASONS: Record<StockOpKind, readonly string[]> = { output: [], writeOff: WRITE_OFF_REASONS, supplierReturn: SUPPLIER_RETURN_REASONS };
const SELECTED = 'border-gray-900 bg-gray-900 text-white';
const isDraft = (v: unknown): v is Draft => Boolean(v) && isOpLines((v as Draft).lines);

type Props = { kind: StockOpKind; products: SheetProduct[]; timeZone: string; workers?: Ref[]; suppliers?: Ref[] };

/** Выпуск, списание, возврат поставщику (§13): одна форма → «Записано». У списания и возврата — причина и обязательное фото (§14). */
export function StockOpForm({ kind, products, timeZone, workers = [], suppliers = [] }: Props) {
  const t = useTranslations('movement');
  const locale = resolveLocale(useLocale());
  const key = draftKey(ROUTE[kind]);
  const [form, setForm] = useState<Draft>(EMPTY);
  const [dirty, setDirty] = useState(false);
  // Снимок уже загружен: его id живёт в черновике, а PhotoCapture своё превью не принимает — вернувшееся фото показываем рядом.
  const [restoredPhoto, setRestoredPhoto] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [loaded, setLoaded] = useState<{ supplierId: Id; list: SupplierPurchaseRef[] } | null>(null);
  useDraftSave(key, form, dirty);
  const change = (patch: Partial<Draft>) => { setDirty(true); setConfirmed(false); setForm((f) => ({ ...f, ...patch })); };
  const setPhoto = (photoId: Id | null) => { setDirty(true); setRestoredPhoto(false); setForm((f) => ({ ...f, photoId })); };
  const restore = (v: unknown) => {
    if (!isDraft(v)) return;
    const next = { ...EMPTY, ...v };
    setForm(next);
    setRestoredPhoto(next.photoId !== null);
  };

  const send = useCallback((idempotencyKey: string): Promise<ActionResponse<PostedResult>> => {
    const clientCreatedAt = new Date().toISOString();
    const reasonText = form.reasonText.trim() || null;
    const photoIds = form.photoId ? [form.photoId] : [];
    if (kind === 'output') {
      return outputAction({ idempotencyKey, clientCreatedAt, lines: form.lines.map((l) => ({ ...toQtyLine(l), workerId: l.workerId ?? null })) });
    }
    const lines = form.lines.map(toQtyLine);
    if (kind === 'writeOff') {
      return writeOffAction({ idempotencyKey, clientCreatedAt, lines, reasonCode: form.reasonCode as WriteOffReason, reasonText, photoIds, overdraftConfirmed: confirmed });
    }
    return supplierReturnAction({ idempotencyKey, clientCreatedAt, lines, supplierId: form.supplierId ?? '', purchaseDocumentId: form.purchaseId,
      reasonCode: form.reasonCode as SupplierReturnReason, reasonText, photoIds, overdraftConfirmed: confirmed });
  }, [kind, form, confirmed]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: () => drafts.clear(key) });
  const over = state.kind === 'invalid' ? (overdraftOf(state.error) ?? []) : [];

  useEffect(() => {
    const supplierId = form.supplierId;
    if (kind !== 'supplierReturn' || !supplierId) return;
    let live = true;
    // Ссылка на закупку необязательна: не загрузился список — остаётся «Без ссылки», сервер всё равно проверит выбранную.
    void supplierPurchasesAction(supplierId).then((r) => { if (live && !('crash' in r) && r.ok) setLoaded({ supplierId, list: r.data }); },
      () => undefined);
    return () => { live = false; };
  }, [kind, form.supplierId]);
  const purchases = loaded && loaded.supplierId === form.supplierId ? loaded.list : [];
  const dateOf = (iso: string) => new Intl.DateTimeFormat(locale, { timeZone, dateStyle: 'short' }).format(new Date(iso));

  const needsReason = kind !== 'output';
  const reasonOk = !needsReason || (form.reasonCode !== null && (form.reasonCode !== 'other' || form.reasonText.trim().length > 0) && form.photoId !== null);
  const ready = form.lines.length > 0 && (over.length === 0 || confirmed) && reasonOk && (kind !== 'supplierReturn' || form.supplierId !== null);
  const done = state.kind === 'done' ? state.data : null;
  const setLineWorker = (lineKey: string, workerId: Id | null) => change({ lines: form.lines.map((x) => (x.key === lineKey ? { ...x, workerId } : x)) });

  return (
    <Screen titleKey={`movement.${kind}.title`} backHref={done ? undefined : '/l'}
      primaryAction={done ? undefined : { labelKey: `movement.${kind}.submit`, form: FORM_ID, disabled: !ready || state.kind === 'sending' }}>
      {done ? <Posted title={t(`${kind}.done`)} result={done} /> : (
        <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
          <DraftPrompt<unknown> draftKey={key} onRestore={restore} onDiscard={() => undefined} />
          {kind === 'supplierReturn' && (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-base font-medium">{t('supplierReturn.supplier')}</span>
                <select name="supplierId" value={form.supplierId ?? ''} className={INPUT} onChange={(e) => change({ supplierId: e.target.value || null, purchaseId: null })}>
                  <option value="" />
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <FieldError messageKey={fieldError('supplierId')} />
              <label className="block space-y-1">
                <span className="text-base font-medium">{t('supplierReturn.purchase')}</span>
                <select name="purchaseId" value={form.purchaseId ?? ''} disabled={!form.supplierId} className={INPUT}
                  onChange={(e) => change({ purchaseId: e.target.value || null })}>
                  <option value="">{t('supplierReturn.noPurchase')}</option>
                  {purchases.map((p) => <option key={p.documentId} value={p.documentId}>{t('supplierReturn.purchaseOption', { number: p.number, date: dateOf(p.createdAt) })}</option>)}
                </select>
              </label>
              <FieldError messageKey={fieldError('purchaseDocumentId')} />
            </div>
          )}
          <LinesField lines={form.lines} products={products} fieldError={fieldError} onChange={(lines) => change({ lines })}
            extra={kind === 'output' && workers.length > 0 ? (l, i) => (
              <label className="block space-y-1">
                <span className="text-base">{t('output.whoMade')}</span>
                <select name={`worker-${i}`} value={l.workerId ?? ''} className={INPUT} onChange={(e) => setLineWorker(l.key, e.target.value || null)}>
                  <option value="" />
                  {workers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
                <FieldError messageKey={fieldError(`lines.${i}.workerId`)} />
              </label>
            ) : undefined} />
          {needsReason && (
            <fieldset className="space-y-2">
              <legend className="text-base font-medium">{t(`${kind}.reasonCode`)}</legend>
              <div className="grid grid-cols-2 gap-2">
                {REASONS[kind].map((code) => (
                  <button key={code} type="button" aria-pressed={form.reasonCode === code} onClick={() => change({ reasonCode: code })}
                    className={`${SECONDARY_BUTTON} ${form.reasonCode === code ? SELECTED : ''}`}>{t(`${kind}.reasonCodes.${code}`)}</button>
                ))}
              </div>
              <FieldError messageKey={fieldError('reasonCode')} />
            </fieldset>
          )}
          {needsReason && form.reasonCode === 'other' && (
            <label className="block space-y-1">
              <span className="text-base font-medium">{t(`${kind}.reasonText`)}</span>
              <input name="reasonText" value={form.reasonText} maxLength={500} className={INPUT} onChange={(e) => change({ reasonText: e.target.value })} />
            </label>
          )}
          <FieldError messageKey={fieldError('reasonText')} />
          {needsReason && <PhotoField purpose="damage" label={t(`${kind}.photo`)} onUploaded={setPhoto} onRemoved={() => setPhoto(null)} />}
          {needsReason && restoredPhoto && form.photoId && (
            <div className="space-y-2" data-testid="restored-photo">
              {/* eslint-disable-next-line @next/next/no-img-element -- снимок с правами на каждый запрос (/api/files), оптимизатору Next нечего делать */}
              <img src={`/api/files/${form.photoId}`} alt={t('draftPhoto.restored')} className="h-32 w-auto rounded-lg border border-gray-200" />
              <button type="button" className={SECONDARY_BUTTON} onClick={() => setPhoto(null)}>{t('draftPhoto.remove')}</button>
            </div>
          )}
          <FieldError messageKey={fieldError('photoIds')} />
          <OverdraftConfirm lines={over} confirmed={confirmed} onChange={setConfirmed} />
          {over.length === 0 && <FormStatus state={state} onRetry={retry} />}
        </form>
      )}
    </Screen>
  );
}
