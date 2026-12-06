'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { BlindSheet } from '@/domain/receiving/types';
import { DraftPrompt } from '@/ui/kit/DraftPrompt';
import { draftKey, drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { confirmReceiptAction } from '../actions';
import { AddProduct, isLineArray, LineEditor, newLine, toReceiptInput, useDraftSave, useLines } from '../lines';
import type { SheetProduct } from '../products';

const FORM_ID = 'blind-sheet';

/** Шаг 1 — слепой лист (§9): только названия и единицы; ввод живёт на телефоне до «Подтвердить». */
export function BlindSheetForm({ sheet, products }: { sheet: BlindSheet; products: SheetProduct[] }) {
  const t = useTranslations('receiving.ui.sheet');
  const router = useRouter();
  const key = draftKey('/l/receive', sheet.documentId);
  const { lines, dirty, restore, update, remove, add } = useLines(() => sheet.lines.map((l) =>
    newLine({ id: l.productId, name: l.productName, baseUnit: l.unit, packUnits: l.packUnits, hasPieces: l.hasPieces }, l.lineId)));
  useDraftSave(key, lines, dirty);
  const send = useCallback((idempotencyKey: string) => confirmReceiptAction({ idempotencyKey, documentId: sheet.documentId,
    lines: lines.map(toReceiptInput), photoIds: [], clientCreatedAt: new Date().toISOString() }), [lines, sheet.documentId]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: (data) => {
    drafts.clear(key);
    router.replace(`/l/receive/${sheet.documentId}?receipt=${data.receiptId}`);
  } });

  return (
    <Screen titleKey="receiving.ui.sheet.title" titleValues={{ number: sheet.number }} backHref="/l"
      primaryAction={{ labelKey: 'receiving.ui.sheet.confirm', form: FORM_ID, disabled: state.kind === 'sending' || state.kind === 'done' }}>
      <DraftPrompt<unknown> draftKey={key} onRestore={(value) => { if (isLineArray(value)) restore(value); }} onDiscard={() => undefined} />
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {sheet.from && <p className="text-body">{t('from', { name: sheet.from.name })}</p>}
        <p className="text-body text-ink-muted">{t('hint')}</p>
        <ul className="space-y-3">
          {lines.map((line, i) => (
            <LineEditor key={line.key} line={line} index={i} onUpdate={update(i)} onRemove={line.lineId === null ? remove(i) : undefined}
              fieldError={fieldError} />
          ))}
        </ul>
        <FieldError messageKey={fieldError('lines')} />
        <AddProduct products={products} onPick={add} />
        <FormStatus state={state} onRetry={retry} />
      </form>
    </Screen>
  );
}
