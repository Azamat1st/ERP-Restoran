'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { Locale } from '@/domain/platform/types';
import type { Comparison, ComparisonStatus } from '@/domain/receiving/types';
import { formatMoney } from '@/i18n/format';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { QtyInput } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { useSubmit } from '@/ui/kit/submit';
import { PRIMARY_BUTTON, SECONDARY_BUTTON, type Tone, TONE_CLASSES } from '@/ui/kit/tone';
import { ComparisonTable } from '@/ui/receiving/ComparisonTable';
import { recountAction } from './actions';
import { emptyQty, qtyFields } from './lines';

const STATUS_TONE: Record<ComparisonStatus, Tone> = { match: 'ok', within_tolerance: 'warn', discrepancy: 'bad' };

/** Шаг «Результат» (§9): статус, «не вслепую», таблица сравнения; при строках вне допуска — один пересчёт в тот же день. */
export function ResultView({ comparison: initial, currencySymbol }: { comparison: Comparison; currencySymbol: string }) {
  const t = useTranslations('receiving.ui.result');
  const locale = useLocale() as Locale;
  const [comparison, setComparison] = useState(initial);
  const [recounting, setRecounting] = useState(false);
  const money = (value: number) => formatMoney(value, { locale, symbol: currencySymbol });
  return (
    <Screen titleKey="receiving.ui.result.title" titleValues={{ number: comparison.incomingNumber }} backHref="/l"
      primaryAction={{ labelKey: 'receiving.ui.result.home', href: '/l' }}>
      <div className="space-y-4">
        <p role="status" className={`rounded-card border p-4 text-h2 font-semibold ${TONE_CLASSES[STATUS_TONE[comparison.status]]}`}>
          {t(comparison.status)}
        </p>
        {(!comparison.isBlind || comparison.recounted) && (
          <p className="flex flex-wrap gap-2 text-base">
            {!comparison.isBlind && <span className={`rounded-full border px-3 py-1 ${TONE_CLASSES.warn}`}>{t('notBlind')}</span>}
            {comparison.recounted && <span className={`rounded-full border px-3 py-1 ${TONE_CLASSES.transit}`}>{t('recounted')}</span>}
          </p>
        )}
        <ComparisonTable comparison={comparison} currencySymbol={currencySymbol} />
        {comparison.shortageValue !== null && comparison.shortageValue > 0 && <p className="text-base">{t('shortage', { value: money(comparison.shortageValue) })}</p>}
        {comparison.surplusValue !== null && comparison.surplusValue > 0 && <p className="text-base">{t('surplus', { value: money(comparison.surplusValue) })}</p>}
        {comparison.canRecount && !recounting && (
          <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => setRecounting(true)}>{t('recount')}</button>
        )}
        {recounting && <RecountForm comparison={comparison} onDone={(next) => { setComparison(next); setRecounting(false); }} />}
      </div>
    </Screen>
  );
}

/** Пересчёт (история 50): снова вслепую — только строки вне допуска, поля пустые. */
function RecountForm({ comparison, onDone }: { comparison: Comparison; onDone: (next: Comparison) => void }) {
  const t = useTranslations('receiving.ui.result');
  const out = comparison.lines.filter((l) => !l.withinTolerance);
  const [values, setValues] = useState(() => out.map(() => emptyQty()));
  const product = (i: number) => ({ baseUnit: out[i].unit, packUnits: [], hasPieces: out[i].receivedPieces !== null });
  const send = useCallback((idempotencyKey: string) => recountAction({ idempotencyKey, receiptId: comparison.receiptId,
    lines: out.map((l, i) => ({ productId: l.productId, ...qtyFields(product(i), values[i]) })) }),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- out и product выводятся из comparison
  [comparison, values]);
  const { state, submit, retry, fieldError } = useSubmit(send, { onDone: (data) => onDone(data.comparison) });
  return (
    <form noValidate className="space-y-3 rounded-card border border-line bg-white p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p className="text-base">{t('recountHint')}</p>
      {out.map((line, i) => (
        <div key={line.productId} className="space-y-1">
          <p className="text-h2 font-semibold">{line.productName}</p>
          <QtyInput name={`recount-${i}`} product={product(i)} value={values[i]} errorKey={fieldError(`lines.${i}.qty`)}
            onChange={(v) => setValues((all) => all.map((x, j) => (j === i ? v : x)))} />
        </div>
      ))}
      <FieldError messageKey={fieldError('lines')} />
      <button type="submit" className={PRIMARY_BUTTON} disabled={state.kind === 'sending'}>{t('recountSubmit')}</button>
      <FormStatus state={state} onRetry={retry} />
    </form>
  );
}
