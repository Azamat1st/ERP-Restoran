'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import type { Id } from '@/domain/platform/types';
import { DraftPrompt } from '@/ui/kit/DraftPrompt';
import { draftKey, drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { SupplierPicker } from '@/ui/kit/SupplierPicker';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { receiveUnplannedAction } from '../actions';
import { AddProduct, isLineArray, LineEditor, toReceiptInput, useDraftSave, useLines } from '../lines';
import type { SheetProduct } from '../products';

const FORM_ID = 'unplanned';
const KEY = draftKey('/l/receive/unplanned');
type SupplierRef = { id: Id; name: string };

export function UnplannedForm({ suppliers, products }: { suppliers: SupplierRef[]; products: SheetProduct[] }) {
  const t = useTranslations('receiving.ui.unplanned');
  const router = useRouter();
  const [supplier, setSupplier] = useState<SupplierRef | null>(null);
  const { lines, dirty, restore, update, remove, add, touch } = useLines(() => []);
  const draft = useMemo(() => ({ supplier, lines }), [supplier, lines]);
  useDraftSave(KEY, draft, dirty);
  const send = useCallback((idempotencyKey: string) => receiveUnplannedAction({ idempotencyKey, supplierId: supplier?.id ?? '',
    lines: lines.map(toReceiptInput), photoIds: [], clientCreatedAt: new Date().toISOString() }), [supplier, lines]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: (data) => {
    drafts.clear(KEY);
    router.replace(`/l/receive/${data.purchaseId}?receipt=${data.receiptId}`);
  } });
  const onRestore = (value: unknown) => {
    const saved = value as { supplier?: SupplierRef | null; lines?: unknown } | null;
    if (!saved || !isLineArray(saved.lines)) return;
    setSupplier(saved.supplier && typeof saved.supplier.id === 'string' ? saved.supplier : null);
    restore(saved.lines);
  };

  return (
    <Screen titleKey="receiving.ui.unplanned.title" backHref="/l" primaryAction={supplier
      ? { labelKey: 'receiving.ui.sheet.confirm', form: FORM_ID, disabled: state.kind === 'sending' || state.kind === 'done' } : undefined}>
      <DraftPrompt<unknown> draftKey={KEY} onRestore={onRestore} onDiscard={() => undefined} />
      {!supplier ? (
        <div className="space-y-3">
          <p className="text-h2 font-medium">{t('pickSupplier')}</p>
          <SupplierPicker suppliers={suppliers} onPick={(s) => { touch(); setSupplier({ id: s.id, name: s.name }); }} />
        </div>
      ) : (
        <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-h2 font-semibold">{t('supplier', { name: supplier.name })}</p>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => { touch(); setSupplier(null); }}>{t('change')}</button>
          </div>
          <FieldError messageKey={fieldError('supplierId')} />
          {lines.length === 0 && <p className="text-base text-ink-muted">{t('noLines')}</p>}
          <ul className="space-y-3">
            {lines.map((line, i) => <LineEditor key={line.key} line={line} index={i} onUpdate={update(i)} onRemove={remove(i)} fieldError={fieldError} />)}
          </ul>
          <FieldError messageKey={fieldError('lines')} />
          <AddProduct products={products} onPick={add} />
          <FormStatus state={state} onRetry={retry} />
        </form>
      )}
    </Screen>
  );
}
