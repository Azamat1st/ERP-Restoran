'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { PostedResult } from '@/domain/movement/types';
import type { Id } from '@/domain/platform/types';
import { cuttingFigures, factPctOf, type OpenBatch } from '@/domain/production/types';
import { formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { parseDecimal } from '@/ui/kit/numbers';
import { QtyInput, type QtyInputValue, type QtyProduct } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { type ActionResponse, useSubmit } from '@/ui/kit/submit';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { overdraftOf } from '../_ship/model';
import { OverdraftConfirm } from '../_ship/OverdraftConfirm';
import { LinesField, type OpLine } from '../issue/lines';
import { Posted } from '../issue/Posted';
import { emptyQty } from '../receive/lines';
import { cuttingAction } from './actions';
import { BatchList, useBatchText } from './BatchList';
import { CuttingTotals } from './CuttingTotals';
import { type CuttingProduct, normYieldsOf, partsOf } from './model';

const FORM_ID = 'cutting';
/** Сырьё, которого нет среди активных товаров справочника: поле веса всё равно в кг. */
const KG_ONLY: QtyProduct = { baseUnit: 'kg', packUnits: [], hasPieces: false };

type Props = { batches: OpenBatch[]; products: CuttingProduct[]; timeZone: string; currencySymbol: string; tolerancePct: number };
type Picked = { batch: OpenBatch; raw: QtyInputValue; lines: OpLine[] };

const qtyOf = (value: QtyInputValue): number => parseDecimal(value.text) ?? 0;
const lineOf = (product: CuttingProduct): OpLine => ({ key: crypto.randomUUID(), product, qty: emptyQty() });

/**
 * Разделка партии (R05–R07, решение 9): шаг 1 — партия, шаг 2 — «Взяли, кг», части (подставлены из справочника, «+ Товар»
 * добавляет другую), живая сводка отхода и нормы. Перерасход сырья — та же галочка, что у выдачи. Записано → «Разделка записана».
 */
export function CuttingForm({ batches, products, timeZone, currencySymbol, tolerancePct }: Props) {
  const t = useTranslations('production.cutting');
  const locale = resolveLocale(useLocale());
  const textOf = useBatchText(timeZone, currencySymbol);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const pick = (batch: OpenBatch) => {
    setConfirmed(false);
    setPicked({ batch, raw: { ...emptyQty(), text: batch.remainingQty === null ? '' : String(batch.remainingQty) },
      lines: partsOf(products, batch.productId).map(lineOf) });
  };
  const change = (patch: Partial<Picked>) => { setConfirmed(false); setPicked((p) => (p ? { ...p, ...patch } : p)); };

  const send = useCallback((idempotencyKey: string): Promise<ActionResponse<PostedResult>> => cuttingAction({
    idempotencyKey, clientCreatedAt: new Date().toISOString(), receiptId: picked?.batch.receiptId ?? null, rawProductId: picked?.batch.productId ?? '',
    rawQty: picked ? qtyOf(picked.raw) : 0, parts: (picked?.lines ?? []).map((l) => ({ productId: l.product.id, qty: qtyOf(l.qty) })),
    overdraftConfirmed: confirmed,
  }), [picked, confirmed]);
  const { state, submit, retry, fieldError } = useSubmit(send);
  const done = state.kind === 'done' ? state.data : null;
  const over = state.kind === 'invalid' ? (overdraftOf(state.error) ?? []) : [];
  const rawQty = picked ? qtyOf(picked.raw) : 0;
  const ready = picked !== null && rawQty > 0 && picked.lines.length > 0 && (over.length === 0 || confirmed);

  return (
    <Screen titleKey="production.cutting.title" backHref={done ? undefined : '/l'}
      primaryAction={done || !picked ? undefined : { labelKey: 'production.cutting.submit', form: FORM_ID, disabled: !ready || state.kind === 'sending' }}>
      {done ? <Posted title={t('done')} result={done} /> : !picked ? (
        <BatchList batches={batches} timeZone={timeZone} currencySymbol={currencySymbol} onPick={pick} />
      ) : (
        <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
          <section className="space-y-3 rounded-card border border-line bg-white p-4">
            <div className="space-y-0.5">
              <p className="text-h2 font-semibold">{picked.batch.productName}</p>
              <p className="text-small text-ink-muted">{textOf(picked.batch).origin}</p>
            </div>
            <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => { setConfirmed(false); setPicked(null); }}>{t('otherBatch')}</button>
          </section>
          <FieldError messageKey={fieldError('receiptId')} />
          <QtyInput name="rawQty" label={t('rawQty')} product={products.find((p) => p.id === picked.batch.productId) ?? KG_ONLY}
            value={picked.raw} errorKey={fieldError('rawQty')} onChange={(raw) => change({ raw })} />
          <FieldError messageKey={fieldError('rawProductId')} />
          <h2 className="text-h2 font-semibold">{t('parts')}</h2>
          <PartLines picked={picked} products={products} fieldError={fieldError} onChange={(lines) => change({ lines })}
            normOf={(id) => partsOf(products, picked.batch.productId).find((p) => p.id === id)?.yieldPct ?? null}
            factOf={(qty) => formatQty(factPctOf(qty, rawQty), locale)} />
          <CuttingTotals tolerancePct={tolerancePct}
            figures={cuttingFigures(rawQty, picked.lines.map((l) => qtyOf(l.qty)), normYieldsOf(products, picked.batch.productId))} />
          <OverdraftConfirm lines={over} confirmed={confirmed} onChange={setConfirmed} />
          {over.length === 0 && <FormStatus state={state} onRetry={retry} />}
        </form>
      )}
    </Screen>
  );
}

type PartLinesProps = { picked: Picked; products: CuttingProduct[]; fieldError: (field: string) => string | null; onChange: (lines: OpLine[]) => void;
  normOf: (productId: Id) => number | null; factOf: (qty: number) => string };

/** Части: строки операций точки («Убрать», «+ Товар» — только части этого сырья); под весом — «факт % · норма %». Ошибки команды приходят как `parts.N.*`. */
function PartLines({ picked, products, fieldError, onChange, normOf, factOf }: PartLinesProps) {
  const t = useTranslations('production.cutting');
  const taken = new Set([picked.batch.productId, ...picked.lines.map((l) => l.product.id)]);
  return (
    <LinesField lines={picked.lines} products={partsOf(products, picked.batch.productId).filter((p) => !taken.has(p.id))} fieldError={(f) => fieldError(f.replace(/^lines/, 'parts'))}
      onChange={onChange} extra={(l) => {
        const norm = normOf(l.product.id);
        const qty = qtyOf(l.qty);
        if (norm === null) return null;
        return <p className="text-small text-ink-muted">{qty > 0 ? t('card.partFact', { fact: factOf(qty), norm }) : t('norm', { pct: norm })}</p>;
      }} />
  );
}
