'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import type { CreateRequestResult } from '@/domain/movement/types';
import { DraftPrompt } from '@/ui/kit/DraftPrompt';
import { draftKey, drafts } from '@/ui/kit/drafts';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { parseDecimal } from '@/ui/kit/numbers';
import { QtyInput, type QtyInputValue } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { createRequestAction } from '../../actions';
import { AddProduct, useDraftSave } from '../../receive/lines';
import type { SheetProduct } from '../../receive/products';

const FORM_ID = 'request';
const KEY = draftKey('/l/requests/new');
type Line = { key: string; product: SheetProduct; qty: QtyInputValue };
type Draft = { lines: Line[]; urgent: boolean; urgentReason: string; note: string; neededBy?: string };
const EMPTY: Draft = { lines: [], urgent: false, urgentReason: '', note: '', neededBy: '' };
/** В заявке — только количество и упаковка: штуки и «по одной» не нужны. */
const qtyProduct = (p: SheetProduct) => ({ ...p, hasPieces: false });

const isDraft = (v: unknown): v is Draft => Boolean(v) && Array.isArray((v as Draft).lines)
  && (v as Draft).lines.every((l) => typeof l?.product?.id === 'string' && typeof l?.qty?.text === 'string');

export function RequestForm({ products }: { products: SheetProduct[] }) {
  const t = useTranslations('movement.request');
  const [form, setForm] = useState<Draft>(EMPTY);
  const [dirty, setDirty] = useState(false);
  const [done, setDone] = useState<CreateRequestResult | null>(null);
  const draft = useMemo(() => form, [form]);
  useDraftSave(KEY, draft, dirty);
  const change = (patch: Partial<Draft>) => { setDirty(true); setForm((f) => ({ ...f, ...patch })); };
  const send = useCallback((idempotencyKey: string) => createRequestAction({ idempotencyKey, urgent: form.urgent,
    urgentReason: form.urgent ? form.urgentReason.trim() || null : null, note: form.note.trim() || null, neededBy: form.neededBy || null,
    lines: form.lines.map((l) => ({ productId: l.product.id, qty: parseDecimal(l.qty.text) ?? 0, unit: l.qty.unit })) }), [form]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: (data) => { drafts.clear(KEY); setDone(data); } });

  if (done) {
    return (
      <Screen titleKey="movement.request.sent">
        <div className="space-y-4">
          <div role="status" className={`space-y-2 rounded-card border p-4 ${TONE_CLASSES.ok}`}>
            <h2 className="text-h1 font-semibold">{t('sentNumber', { number: done.number })}</h2>
            <ul className="space-y-1 text-body">
              {done.routes.map((r) => (
                <li key={r.source.kind === 'location' ? r.source.id : 'purchaser'}>
                  {r.source.kind === 'location' ? t('routeLocation', { name: r.source.name, count: r.lineCount }) : t('routePurchaser', { count: r.lineCount })}
                </li>
              ))}
            </ul>
          </div>
          <Link href={`/l/requests?id=${done.requestId}`} className={`${SECONDARY_BUTTON} w-full`}>{t('open')}</Link>
          <Link href="/l" className={PRIMARY_BUTTON}>{t('toHome')}</Link>
        </div>
      </Screen>
    );
  }

  return (
    <Screen titleKey="movement.request.newTitle" backHref="/l"
      primaryAction={{ labelKey: 'movement.request.submit', form: FORM_ID, disabled: form.lines.length === 0 || state.kind === 'sending' }}>
      <DraftPrompt<unknown> draftKey={KEY} onRestore={(v) => { if (isDraft(v)) setForm(v); }} onDiscard={() => undefined} />
      <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {form.lines.length === 0 && <p className="text-body text-ink-muted">{t('noLines')}</p>}
        <ul className="space-y-3">
          {form.lines.map((l, i) => (
            <li key={l.key} className="space-y-2 rounded-card border border-line bg-white p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-h2 font-semibold">{l.product.name}</p>
                <button type="button" className={SECONDARY_BUTTON} onClick={() => change({ lines: form.lines.filter((x) => x.key !== l.key) })}>{t('remove')}</button>
              </div>
              <QtyInput name={`qty-${i}`} product={qtyProduct(l.product)} value={l.qty} errorKey={fieldError(`lines.${i}.qty`)}
                onChange={(qty) => change({ lines: form.lines.map((x) => (x.key === l.key ? { ...x, qty } : x)) })} />
              <FieldError messageKey={fieldError(`lines.${i}.productId`)} />
            </li>
          ))}
        </ul>
        <FieldError messageKey={fieldError('lines')} />
        <AddProduct products={products} onPick={(product) => change({ lines: [...form.lines, { key: crypto.randomUUID(), product, qty: { text: '', unit: null } }] })} />
        <label className="flex min-h-12 items-center gap-3 text-body font-medium">
          <input type="checkbox" name="urgent" className="h-6 w-6" checked={form.urgent} onChange={(e) => change({ urgent: e.target.checked })} />
          {t('urgent')}
        </label>
        {form.urgent && (
          <label className="block space-y-1">
            <span className="text-body font-medium">{t('urgentReason')}</span>
            <input name="urgentReason" value={form.urgentReason} maxLength={500} className={INPUT} aria-invalid={Boolean(fieldError('urgentReason'))}
              onChange={(e) => change({ urgentReason: e.target.value })} />
            <FieldError messageKey={fieldError('urgentReason')} />
          </label>
        )}
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('neededBy')}</span>
          <input type="date" name="neededBy" value={form.neededBy ?? ''} className={INPUT} aria-invalid={Boolean(fieldError('neededBy'))}
            aria-describedby="needed-by-hint" onChange={(e) => change({ neededBy: e.target.value })} />
          <span id="needed-by-hint" className="block text-small text-ink-muted">{t('neededByHint')}</span>
          <FieldError messageKey={fieldError('neededBy')} />
        </label>
        <label className="block space-y-1">
          <span className="text-body font-medium">{t('note')}</span>
          <input name="note" value={form.note} maxLength={500} className={INPUT} onChange={(e) => change({ note: e.target.value })} />
        </label>
        <FormStatus state={state} onRetry={retry} />
      </form>
    </Screen>
  );
}
