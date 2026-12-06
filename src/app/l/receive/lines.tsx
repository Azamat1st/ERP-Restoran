'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import type { ReceiptLineInput, RecountLineInput } from '@/domain/receiving/types';
import { drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { parseDecimal } from '@/ui/kit/numbers';
import { ProductPicker } from '@/ui/kit/ProductPicker';
import { QtyInput, type QtyInputValue, type QtyProduct } from '@/ui/kit/QtyInput';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { PhotoField } from '@/ui/receiving/PhotoField';
import type { SheetProduct } from './products';

/** Строка слепого листа на телефоне: сырое поле количества, «Не пришло», заметка и фото (брак или табло весов). */
export type LineState = { key: string; lineId: Id | null; product: SheetProduct; qty: QtyInputValue; notReceived: boolean; note: string;
  photoId: Id | null };
export type LineUpdate = (fn: (line: LineState) => LineState) => void;

export const emptyQty = (): QtyInputValue => ({ text: '', unit: null, piecesText: '', byOne: null });

export function newLine(product: SheetProduct, lineId: Id | null): LineState {
  return { key: lineId ?? `extra:${product.id}:${crypto.randomUUID()}`, lineId, product, qty: emptyQty(), notReceived: false, note: '', photoId: null };
}

/** Черновик с устройства мог остаться от прошлой версии экрана — берём только узнаваемую форму. */
export function isLineArray(value: unknown): value is LineState[] {
  return Array.isArray(value) && value.every((l) => l && typeof l === 'object' && typeof (l as LineState).key === 'string'
    && typeof (l as LineState).product?.id === 'string' && typeof (l as LineState).qty?.text === 'string');
}

/** Поле количества → вход команды: упаковка уходит именем, «по одной» — весами (сумму и штуки считает сервер). */
export function qtyFields(product: QtyProduct, value: QtyInputValue): Omit<RecountLineInput, 'productId'> {
  const weights = (value.byOne ?? []).map(parseDecimal).filter((w): w is number => w !== null && w > 0);
  const pieces = product.hasPieces && value.piecesText?.trim() ? parseDecimal(value.piecesText) : null;
  return { qty: parseDecimal(value.text), unit: value.unit, pieces, pieceWeights: weights.length > 0 ? weights : null };
}

export function toReceiptInput(line: LineState): ReceiptLineInput {
  const common = { lineId: line.lineId, productId: line.product.id, note: line.note.trim() || null, photoIds: line.photoId ? [line.photoId] : [] };
  if (line.notReceived) return { ...common, qty: null, notReceived: true };
  return { ...common, ...qtyFields(line.product, line.qty) };
}

/** Автосохранение ввода на устройстве (история 49) — только после первой правки, чтобы не затереть черновик до вопроса «Продолжить?». */
export function useDraftSave(key: string, value: unknown, dirty: boolean): void {
  useEffect(() => {
    if (dirty) drafts.save(key, value);
  }, [key, value, dirty]);
}

export function LineEditor({ line, index, onUpdate, onRemove, fieldError }: { line: LineState; index: number; onUpdate: LineUpdate;
  onRemove?: () => void; fieldError: (field: string) => string | null }) {
  const t = useTranslations('receiving.ui.sheet');
  const hasExtras = line.note.trim() !== '' || line.photoId !== null;
  // Заметка и фото — под «Ещё» (U-32): на строке длинной накладной видны только количество и «Не пришло».
  const [moreOpen, setMoreOpen] = useState(false);
  const showMore = moreOpen || hasExtras;
  if (hasExtras && !moreOpen) setMoreOpen(true); // раскрытое не схлопывается, когда фото убрали
  return (
    <li className="space-y-3 rounded-card border border-line bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-h2 font-semibold">
          {line.product.name}
          {line.lineId === null && <span className="ml-2 text-body font-normal text-ink-muted">{t('extra')}</span>}
        </p>
        {onRemove && <button type="button" onClick={onRemove} className={SECONDARY_BUTTON}>{t('remove')}</button>}
      </div>
      {!line.notReceived && (
        <QtyInput name={`qty-${index}`} product={line.product} value={line.qty} errorKey={fieldError(`lines.${index}.qty`)}
          onChange={(qty) => onUpdate((l) => ({ ...l, qty }))} />
      )}
      <FieldError messageKey={fieldError(`lines.${index}.pieces`) ? 'receiving.ui.sheet.piecesError' : null} />
      <div className="flex gap-2">
        <button type="button" aria-pressed={line.notReceived} onClick={() => onUpdate((l) => ({ ...l, notReceived: !l.notReceived }))}
          className={`${SECONDARY_BUTTON} flex-1 ${line.notReceived ? 'border-black bg-black text-white' : ''}`}>
          {t('notReceived')}
        </button>
        <button type="button" aria-expanded={showMore} disabled={hasExtras} onClick={() => setMoreOpen((v) => !v)}
          className={`${SECONDARY_BUTTON} flex-1`}>
          {t('more')}
        </button>
      </div>
      {showMore && (
        <div className="space-y-3">
          <input name={`note-${index}`} aria-label={t('note')} placeholder={t('note')} value={line.note} maxLength={500} className={INPUT}
            onChange={(e) => { const note = e.target.value; onUpdate((l) => ({ ...l, note })); }} />
          <PhotoField purpose={line.product.hasPieces ? 'scale' : 'damage'} label={line.product.hasPieces ? t('scalePhoto') : t('photo')}
            onUploaded={(photoId) => onUpdate((l) => ({ ...l, photoId }))} onRemoved={() => onUpdate((l) => ({ ...l, photoId: null }))} />
        </div>
      )}
    </li>
  );
}

/** «+ Товар»: пришедшее сверх списка (или все строки прихода без заказа). */
export function AddProduct({ products, onPick }: { products: SheetProduct[]; onPick: (product: SheetProduct) => void }) {
  const t = useTranslations('receiving.ui.sheet');
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setOpen(true)}>{t('addProduct')}</button>;
  return <ProductPicker products={products} onPick={(product) => { setOpen(false); onPick(product); }} />;
}

/** Состояние списка строк с флагом «правили» для черновика. */
export function useLines(initial: () => LineState[]) {
  const [lines, setLines] = useState<LineState[]>(initial);
  const [dirty, setDirty] = useState(false);
  const change = (fn: (all: LineState[]) => LineState[]) => { setDirty(true); setLines(fn); };
  return {
    lines, dirty, restore: setLines,
    update: (index: number): LineUpdate => (fn) => change((all) => all.map((l, i) => (i === index ? fn(l) : l))),
    remove: (index: number) => () => change((all) => all.filter((_, i) => i !== index)),
    add: (product: SheetProduct) => change((all) => [...all, newLine(product, null)]),
    touch: () => setDirty(true),
  };
}
