'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { PostedResult } from '@/domain/movement/types';
import type { Id } from '@/domain/platform/types';
import type { RecipeView } from '@/domain/production/types';
import { formatMoney, formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { EmptyState } from '@/ui/kit/EmptyState';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { parseDecimal } from '@/ui/kit/numbers';
import { QtyInput, type QtyInputValue } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { type ActionResponse, useSubmit } from '@/ui/kit/submit';
import { INPUT, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { baseQtyOf, overdraftOf } from '../_ship/model';
import { OverdraftConfirm } from '../_ship/OverdraftConfirm';
import { LinesField, type OpLine, toQtyLine } from '../issue/lines';
import { Posted } from '../issue/Posted';
import { emptyQty } from '../receive/lines';
import type { SheetProduct } from '../receive/products';
import { productionAction } from './actions';
import { normOf, productOf } from './model';

const FORM_ID = 'production';
type Ref = { id: Id; name: string };
type Props = { recipes: RecipeView[]; products: SheetProduct[]; workers: Ref[]; currencySymbol: string };
type Picked = { recipe: RecipeView; output: QtyInputValue; lines: OpLine[]; workerId: Id | null };

const qtyText = (v: number): QtyInputValue => ({ ...emptyQty(), text: String(v) });
/** Сделано в базовой единице выпуска: «2 лотка» по 10 шт — 20 шт (по нему норма сырья и себестоимость по рецепту). */
const outputOf = (p: Picked, products: readonly SheetProduct[]): number =>
  baseQtyOf(productOf(products, p.recipe.productId, p.recipe.productName, p.recipe.unit), p.output);

/** Строки сырья по норме на выход: строки, убранные человеком, не возвращаются; добавленные остаются с его количеством. */
function refill(p: Picked, output: QtyInputValue, products: readonly SheetProduct[]): Picked {
  const next = { ...p, output };
  const out = outputOf(next, products);
  return { ...next, lines: p.lines.map((l) => {
    const norm = normOf(p.recipe, l.product.id, out);
    return norm === null ? l : { ...l, qty: qtyText(norm) };
  }) };
}

/**
 * Выпуск по рецепту (R10, решение 9): шаг 1 — рецепт; шаг 2 — «Сколько сделали», строки сырья по норме (каждая правится или
 * убирается, «+ Товар» добавляет), «Кто делал». Себестоимость по рецепту — только ролям с деньгами (её отдаёт домен). Перерасход — та же галочка.
 */
export function ProductionForm({ recipes, products, workers, currencySymbol }: Props) {
  const t = useTranslations('production.run');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  const [picked, setPicked] = useState<Picked | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const num = (v: number) => formatQty(v, locale);
  /** Подпись выхода — вне кнопки: карточка рецепта — данные, а не подпись кнопки для экскурсии. */
  const yieldOf = (r: RecipeView) => t('recipeYield', { qty: num(r.outputQty), unit: tu(r.unit) });

  const pick = (recipe: RecipeView) => {
    setConfirmed(false);
    setPicked({ recipe, output: qtyText(recipe.outputQty), workerId: null, lines: recipe.lines.map((l) => ({ key: crypto.randomUUID(),
      product: productOf(products, l.productId, l.productName, l.unit), qty: qtyText(l.qty) })) });
  };
  const change = (next: (p: Picked) => Picked) => { setConfirmed(false); setPicked((p) => (p ? next(p) : p)); };

  // Количество и упаковка — как ввёл человек: в базовую единицу переводит команда (toBaseQty).
  const send = useCallback((idempotencyKey: string): Promise<ActionResponse<PostedResult>> => productionAction({
    idempotencyKey, clientCreatedAt: new Date().toISOString(), recipeId: picked?.recipe.id ?? '',
    outputQty: picked ? (parseDecimal(picked.output.text) ?? 0) : 0, outputUnit: picked?.output.unit ?? null,
    consumption: (picked?.lines ?? []).map((l) => { const q = toQtyLine(l); return { productId: q.productId, qty: q.qty, unit: q.unit ?? null }; }),
    workerId: picked?.workerId ?? null, overdraftConfirmed: confirmed,
  }), [picked, confirmed]);
  const { state, submit, retry, fieldError } = useSubmit(send);
  const done = state.kind === 'done' ? state.data : null;
  const over = state.kind === 'invalid' ? (overdraftOf(state.error) ?? []) : [];
  const ready = picked !== null && outputOf(picked, products) > 0 && picked.lines.length > 0 && (over.length === 0 || confirmed);

  return (
    <Screen titleKey="production.run.title" backHref={done ? undefined : '/l'}
      primaryAction={done || !picked ? undefined : { labelKey: 'production.run.submit', form: FORM_ID, disabled: !ready || state.kind === 'sending' }}>
      {done ? <Posted title={t('done')} result={done} /> : !picked ? (
        recipes.length === 0 ? <EmptyState titleKey="production.run.empty" /> : (
          <ul className="space-y-3" data-testid="production-recipes">
            {recipes.map((r) => (
              <li key={r.id}>
                <button type="button" className="w-full rounded-card border border-line bg-white p-4 text-left" onClick={() => pick(r)}>
                  <span className="block text-h2 font-semibold">{r.productName}</span>
                  <span className="block text-small text-ink-muted">{yieldOf(r)}</span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <form id={FORM_ID} noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
          <section className="space-y-3 rounded-card border border-line bg-white p-4">
            <div className="space-y-0.5">
              <p className="text-h2 font-semibold">{picked.recipe.productName}</p>
              <p className="text-small text-ink-muted">{yieldOf(picked.recipe)}</p>
            </div>
            <button type="button" className={`${SECONDARY_BUTTON} w-full`} onClick={() => { setConfirmed(false); setPicked(null); }}>{t('otherRecipe')}</button>
          </section>
          <FieldError messageKey={fieldError('recipeId')} />
          <QtyInput name="outputQty" label={t('outputQty')} product={productOf(products, picked.recipe.productId, picked.recipe.productName, picked.recipe.unit)}
            value={picked.output} errorKey={fieldError('outputQty')} onChange={(output) => change((p) => refill(p, output, products))} />
          <h2 className="text-h2 font-semibold">{t('raw')}</h2>
          <p className="text-small text-ink-muted">{t('hint')}</p>
          <LinesField lines={picked.lines} fieldError={(f) => fieldError(f.replace(/^lines/, 'consumption'))}
            products={products.filter((p) => p.id !== picked.recipe.productId && !picked.lines.some((l) => l.product.id === p.id))}
            onChange={(lines) => change((p) => ({ ...p, lines }))} extra={(l) => {
              const norm = normOf(picked.recipe, l.product.id, outputOf(picked, products));
              return <p className="text-small text-ink-muted">{norm === null ? t('notInRecipe') : t('norm', { qty: num(norm), unit: tu(l.product.baseUnit) })}</p>;
            }} />
          {workers.length > 0 && (
            <label className="block space-y-1">
              <span className="text-body text-ink-muted">{t('worker')}</span>
              <select name="workerId" value={picked.workerId ?? ''} className={INPUT}
                onChange={(e) => change((p) => ({ ...p, workerId: e.target.value || null }))}>
                <option value="">{t('workerNone')}</option>
                {workers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
              <FieldError messageKey={fieldError('workerId')} />
            </label>
          )}
          <EstCost recipe={picked.recipe} outputQty={outputOf(picked, products)} format={(v) => formatMoney(v, { locale, symbol: currencySymbol })} />
          <OverdraftConfirm lines={over} confirmed={confirmed} onChange={setConfirmed} />
          {over.length === 0 && <FormStatus state={state} onRetry={retry} />}
        </form>
      )}
    </Screen>
  );
}

/** Себестоимость по рецепту сейчас (решение 5.2): домен отдаёт её только ролям с деньгами товара; иначе блока нет. */
function EstCost({ recipe, outputQty, format }: { recipe: RecipeView; outputQty: number; format: (v: number) => string }) {
  const t = useTranslations('production.run');
  if (recipe.estUnitCost === undefined || recipe.estUnitCost === null) return null;
  const rows: Array<[string, string]> = [[t('estTotal'), format(Math.round(recipe.estUnitCost * outputQty))], [t('estUnit'), format(recipe.estUnitCost)]];
  return (
    <dl className="space-y-2 rounded-card border border-line bg-white p-4" data-testid="production-cost">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-3">
          <dt className="text-body text-ink-muted">{label}</dt>
          <dd className="text-body font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
