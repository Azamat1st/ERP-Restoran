'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { LinesField, type OpLine, toQtyLine } from '@/app/l/issue/lines';
import { emptyQty } from '@/app/l/receive/lines';
import type { SheetProduct } from '@/app/l/receive/products';
import type { Id } from '@/domain/platform/types';
import type { RecipeView } from '@/domain/production/types';
import { formatMoney, formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { parseDecimal } from '@/ui/kit/numbers';
import { QtyInput, type QtyInputValue } from '@/ui/kit/QtyInput';
import { Sheet } from '@/ui/kit/Sheet';
import { type ActionResponse, useSubmit } from '@/ui/kit/submit';
import { Tag } from '@/ui/kit/Tag';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { saveRecipeAction, setRecipeActiveAction } from './actions';

type Props = { recipes: RecipeView[]; products: SheetProduct[]; currencySymbol: string };
/** Открытая форма: новый рецепт (`recipe: null`) или правка существующего. */
type Editing = { recipe: RecipeView | null };

const qtyText = (v: number): QtyInputValue => ({ ...emptyQty(), text: String(v) });
const productOf = (products: readonly SheetProduct[], id: Id, name: string, unit: SheetProduct['baseUnit']): SheetProduct =>
  products.find((p) => p.id === id) ?? { id, name, baseUnit: unit, packUnits: [], hasPieces: false };

/** Рецепты (решение 9): список — выпуск, выход, строк сырья, «по рецепту сейчас ≈ X за единицу»; «Новый рецепт» и карточка открывают форму. */
export function RecipesEditor({ recipes, products, currencySymbol }: Props) {
  const t = useTranslations('production.recipes');
  const tu = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  const [editing, setEditing] = useState<Editing | null>(null);
  const num = (v: number) => formatQty(v, locale);
  /** Подписи карточки — вне кнопки: это данные рецепта, а не подпись кнопки для экскурсии. */
  const inactive = t('inactive');
  const metaOf = (r: RecipeView) => `${t('yield', { qty: num(r.outputQty), unit: tu(r.unit) })} · ${t('lines', { count: r.lines.length })}`;
  const costOf = (r: RecipeView) => (r.estUnitCost === undefined || r.estUnitCost === null ? null
    : t('estUnitCost', { cost: formatMoney(r.estUnitCost, { locale, symbol: currencySymbol }) }));
  return (
    <div className="space-y-4">
      <button type="button" className={`${PRIMARY_BUTTON} w-full`} onClick={() => setEditing({ recipe: null })}>{t('new')}</button>
      <ul className="space-y-3" data-testid="recipes-admin-list">
        {recipes.map((r) => (
          <li key={r.id}>
            <button type="button" className="w-full space-y-1 rounded-card border border-line bg-white p-4 text-left" onClick={() => setEditing({ recipe: r })}>
              <span className="flex items-center justify-between gap-2">
                <span className="text-h2 font-semibold">{r.productName}</span>
                {!r.isActive && <Tag tone="neutral">{inactive}</Tag>}
              </span>
              <span className="block text-small text-ink-muted">{metaOf(r)}</span>
              {costOf(r) !== null && <span className="block text-small">{costOf(r)}</span>}
            </button>
          </li>
        ))}
      </ul>
      {editing && <RecipeSheet recipe={editing.recipe} products={products} onClose={() => setEditing(null)} />}
    </div>
  );
}

type FormState = { productId: Id | ''; output: QtyInputValue; lines: OpLine[]; note: string };

const initialOf = (recipe: RecipeView | null, products: readonly SheetProduct[]): FormState => recipe === null
  ? { productId: '', output: emptyQty(), lines: [], note: '' }
  : { productId: recipe.productId, output: qtyText(recipe.outputQty), note: recipe.note ?? '',
    lines: recipe.lines.map((l) => ({ key: crypto.randomUUID(), product: productOf(products, l.productId, l.productName, l.unit), qty: qtyText(l.qty) })) };

/** Форма рецепта в `Sheet`: что выпускаем, сколько выходит, из чего и сколько; «Сохранить рецепт», у существующего — «Убрать / Вернуть рецепт». */
function RecipeSheet({ recipe, products, onClose }: { recipe: RecipeView | null; products: SheetProduct[]; onClose: () => void }) {
  const t = useTranslations('production.recipes');
  const tu = useTranslations('common.unit');
  const [form, setForm] = useState<FormState>(() => initialOf(recipe, products));
  const output = products.find((p) => p.id === form.productId) ?? (recipe ? productOf(products, recipe.productId, recipe.productName, recipe.unit) : null);

  // Количество и упаковка — как ввёл человек: в базовую единицу переводит команда (toBaseQty), рецепт хранит базовую.
  const save = useCallback((idempotencyKey: string): Promise<ActionResponse<{ id: Id }>> => saveRecipeAction({
    idempotencyKey, id: recipe?.id ?? null, productId: form.productId, outputQty: parseDecimal(form.output.text) ?? 0, outputUnit: form.output.unit,
    lines: form.lines.map((l) => { const q = toQtyLine(l); return { productId: q.productId, qty: q.qty, unit: q.unit ?? null }; }),
    note: form.note.trim() === '' ? null : form.note.trim(),
  }).then((r) => { if ('ok' in r && r.ok) onClose(); return r; }), [form, recipe, onClose]);
  const saving = useSubmit(save);
  const toggle = useCallback((): Promise<ActionResponse<void>> => setRecipeActiveAction({ id: recipe?.id ?? '', active: !recipe?.isActive })
    .then((r) => { if ('ok' in r && r.ok) onClose(); return r; }), [recipe, onClose]);
  const toggling = useSubmit(toggle);
  const busy = saving.state.kind === 'sending' || toggling.state.kind === 'sending';

  return (
    <Sheet open onClose={onClose} title={recipe ? t('edit', { name: recipe.productName }) : t('new')}
      footer={(
        <div className="flex flex-col gap-3">
          <button type="submit" form="recipe" className={`${PRIMARY_BUTTON} w-full`} disabled={busy}>{t('save')}</button>
          {recipe && (
            <button type="button" className={`${SECONDARY_BUTTON} w-full`} disabled={busy} onClick={() => void toggling.submit()}>
              {recipe.isActive ? t('deactivate') : t('activate')}
            </button>
          )}
        </div>
      )}>
      <form id="recipe" noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!busy) void saving.submit(); }}>
        <label className="block space-y-1">
          <span className="text-body text-ink-muted">{t('product')}</span>
          <select name="productId" value={form.productId} className={INPUT} onChange={(e) => setForm((f) => ({ ...f, productId: e.target.value, output: { ...f.output, unit: null } }))}>
            <option value="">{t('pick')}</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}, {tu(p.baseUnit)}</option>)}
          </select>
          <FieldError messageKey={saving.fieldError('productId')} />
        </label>
        {output && (
          <QtyInput name="outputQty" label={t('outputQty')} product={output} value={form.output} errorKey={saving.fieldError('outputQty')}
            onChange={(v) => setForm((f) => ({ ...f, output: v }))} />
        )}
        <h3 className="text-h2 font-semibold">{t('raw')}</h3>
        <LinesField lines={form.lines} fieldError={saving.fieldError} onChange={(lines) => setForm((f) => ({ ...f, lines }))}
          products={products.filter((p) => p.id !== form.productId && !form.lines.some((l) => l.product.id === p.id))} />
        <label className="block space-y-1">
          <span className="text-body text-ink-muted">{t('note')}</span>
          <input name="note" value={form.note} maxLength={500} className={INPUT} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
        </label>
        <FormStatus state={saving.state} onRetry={saving.retry} />
        <FormStatus state={toggling.state} onRetry={toggling.retry} />
      </form>
    </Sheet>
  );
}
