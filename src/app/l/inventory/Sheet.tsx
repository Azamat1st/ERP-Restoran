'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { InventoryCountInput, InventoryResult, InventorySheet, InventorySheetLine } from '@/domain/movement/types';
import type { Id } from '@/domain/platform/types';
import { ConfirmSheet } from '@/ui/kit/ConfirmSheet';
import { FieldError } from '@/ui/kit/FieldError';
import { FormStatus } from '@/ui/kit/FormStatus';
import { ProductPicker } from '@/ui/kit/ProductPicker';
import { QtyInput, type QtyInputValue } from '@/ui/kit/QtyInput';
import { Screen } from '@/ui/kit/Screen';
import { SUBMIT_TIMEOUT_MS, useSubmit, withTimeout } from '@/ui/kit/submit';
import { SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import type { SheetProduct } from '../receive/products';
import { finishInventoryAction, getInventoryAction, saveInventoryCountsAction } from './actions';
import { CancelPanel } from './CancelPanel';
import { blankCount, type CountLine, SAVE_DELAY_MS, type SaveState, toCountInput, toCountLines } from './model';

type Props = { sheet: InventorySheet; products: SheetProduct[]; canCancel: boolean; onFinished: (result: InventoryResult) => void;
  onCancelled: () => void; market: boolean };

/** Лист без цифр учёта: каждое число — сразу на сервер (с паузой на набор, уход из поля — немедленно); «+ Товар»; «Завершить». */
export function Sheet({ sheet, products, canCancel, onFinished, onCancelled, market }: Props) {
  const t = useTranslations('movement.inventory.ui');
  const tr = useTranslations();
  const [lines, setLines] = useState<CountLine[]>(() => toCountLines(sheet.lines));
  const [picking, setPicking] = useState(false);
  const [confirm, setConfirm] = useState<InventorySheet | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const { flush, queue } = useAutoSave(sheet.inventoryId, setLines, setFailure);

  const setValue = (productId: Id, value: QtyInputValue) => {
    const line = lines.find((l) => l.line.productId === productId)?.line;
    if (!line) return;
    const count = toCountInput(line, value);
    setLines((all) => all.map((l) => (l.line.productId === productId ? { ...l, value, save: count ? 'pending' : 'invalid' } : l)));
    if (count) queue(count, false);
  };

  const addProduct = (p: SheetProduct) => {
    setPicking(false);
    if (lines.some((l) => l.line.productId === p.id)) return;
    const line: InventorySheetLine = { productId: p.id, productName: p.name, unit: p.baseUnit, hasPieces: p.hasPieces, packUnits: p.packUnits,
      qty: null, pieces: null };
    setLines((all) => [...all, { line, value: { text: '', unit: null, piecesText: '', byOne: null }, save: 'pending' }]);
    queue({ productId: p.id, qty: null }, true);
  };

  /** «Завершить»: досохранить, взять лист с сервера (второе устройство могло досчитать) и показать подтверждение. */
  const prepare = useCallback(async () => {
    const r = await withTimeout(getInventoryAction({ inventoryId: sheet.inventoryId }), SUBMIT_TIMEOUT_MS);
    if ('crash' in r || !r.ok) throw new Error('crash' in r ? r.crash.requestId : r.error.messageKey);
    return r.data;
  }, [sheet.inventoryId]);

  const openConfirm = async () => {
    setFailure(null);
    if (lines.some((l) => l.save === 'invalid')) return setFailure('common.form.checkFields');
    if (!(await flush())) return;
    try {
      const fresh = await prepare();
      setLines(toCountLines(fresh.lines));
      setConfirm(fresh);
    } catch {
      setFailure('common.network.notSent');
    }
  };

  const available = products.filter((p) => !lines.some((l) => l.line.productId === p.id));
  return (
    <Screen titleKey={market ? 'movement.inventory.ui.market.sheetTitle' : 'movement.inventory.ui.sheetTitle'} titleValues={{ number: sheet.number }} backHref="/l"
      primaryAction={confirm ? undefined : { labelKey: 'movement.inventory.ui.finish', onClick: () => void openConfirm() }}>
      <div className="space-y-4">
        {sheet.kind === 'opening' && (
          <p className={`rounded-card border p-3 text-body font-medium ${TONE_CLASSES.transit}`}>{market ? t('market.openingHint') : t('openingHint')}</p>
        )}
        <p className="text-body text-ink-muted">{t('hint')}</p>
        {failure && <p role="alert" className={`rounded-card border p-3 text-body ${TONE_CLASSES.bad}`}>{tr(failure)}</p>}
        {lines.length === 0 && <p className="text-body text-ink-muted">{t('emptySheet')}</p>}
        <ul className="space-y-3">
          {lines.map((l, i) => (
            <li key={l.line.productId} className="space-y-2 rounded-card border border-line bg-white p-3"
              onBlur={() => void flush()}>
              <p className="text-h2 font-semibold">{l.line.productName}</p>
              <QtyInput product={{ baseUnit: l.line.unit, packUnits: l.line.packUnits, hasPieces: l.line.hasPieces }} value={l.value}
                name={`count-${i}`} label={t('counted')} onChange={(v) => setValue(l.line.productId, v)} />
              <SaveNote state={l.save} hasValue={l.value.text.trim() !== ''} onRetry={() => void flush()} />
            </li>
          ))}
        </ul>
        {picking ? <ProductPicker products={available} onPick={addProduct} />
          : <button type="button" onClick={() => setPicking(true)} className={`${SECONDARY_BUTTON} w-full`}>{t('addProduct')}</button>}
        {confirm && <FinishConfirm sheet={confirm} market={market} onBack={() => setConfirm(null)} onFinished={onFinished} />}
        {canCancel && !confirm && <CancelPanel inventoryId={sheet.inventoryId} reasonRequired={false} onDone={onCancelled} />}
      </div>
    </Screen>
  );
}

function SaveNote({ state, hasValue, onRetry }: { state: SaveState; hasValue: boolean; onRetry: () => void }) {
  const t = useTranslations('movement.inventory.ui.save');
  if (state === 'invalid') return <FieldError messageKey="errors.field.invalid" />;
  if (state === 'failed') {
    return (
      <p className={`flex items-center justify-between gap-2 rounded-control border p-2 text-body ${TONE_CLASSES.bad}`}>
        {t('failed')}
        <button type="button" onClick={onRetry} className={SECONDARY_BUTTON}>{t('retry')}</button>
      </p>
    );
  }
  if (state === 'pending' || state === 'saving') return <p className="text-small text-ink-muted">{t('saving')}</p>;
  return hasValue ? <p className="text-small text-green-text">{t('saved')}</p> : null;
}

/**
 * Подтверждение: число пустых строк с выбором и предупреждение о движениях за время подсчёта (§10, U-28).
 * Лист `ConfirmSheet`: безопасная главная кнопка — «Вернуться к листу» (при пустых строках — «досчитать»).
 * Отказ сервера или сети уводит лист и показывает статус на экране — под листом он был бы не виден.
 */
function FinishConfirm({ sheet, market, onBack, onFinished }: { sheet: InventorySheet; market: boolean; onBack: () => void;
  onFinished: (r: InventoryResult) => void }) {
  const t = useTranslations('movement.inventory.ui.confirm');
  const tm = useTranslations('movement.inventory.ui.market');
  const blanks = blankCount(sheet.lines);
  const send = useCallback(() => finishInventoryAction({ inventoryId: sheet.inventoryId, blanks: blanks > 0 ? 'keep_book' : 'block' }),
    [sheet.inventoryId, blanks]);
  const { state, submit, retry } = useSubmit(send, { onDone: onFinished });
  const failed = state.kind === 'offline' || state.kind === 'crash' || state.kind === 'invalid';
  const consequence = [sheet.movementsDuringCount > 0 ? t('movements', { count: sheet.movementsDuringCount }) : null,
    blanks > 0 ? t('blanks', { count: blanks }) : t('allCounted')].filter(Boolean).join(' ');
  return (
    <>
      <ConfirmSheet open={!failed} onClose={onBack} onConfirm={() => void submit()} busy={state.kind === 'sending'}
        title={market ? tm('confirmTitle') : t('title')} consequence={consequence} confirmLabel={blanks > 0 ? t('keepBook') : t('finish')}
        cancelLabel={blanks > 0 ? t('block') : t('back')} />
      {failed && (
        <div className="space-y-3">
          <FormStatus state={state} onRetry={retry} />
          <button type="button" onClick={onBack} className={`${SECONDARY_BUTTON} w-full`}>{t('back')}</button>
        </div>
      )}
    </>
  );
}

type SetLines = (fn: (all: CountLine[]) => CountLine[]) => void;

/** Очередь сохранения: последнее число по каждому товару уходит пачкой; строка «Сохранено», только если новее правки не было. */
function useAutoSave(inventoryId: Id, setLines: SetLines, setFailure: (messageKey: string | null) => void) {
  const pending = useRef(new Map<Id, InventoryCountInput>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mark = useCallback((ids: Id[], save: SaveState) => {
    const newer = new Set(pending.current.keys());
    const target = new Set(ids.filter((id) => !newer.has(id)));
    setLines((all) => all.map((l) => (target.has(l.line.productId) ? { ...l, save } : l)));
  }, [setLines]);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const batch = new Map(pending.current);
    if (batch.size === 0) return true;
    pending.current = new Map();
    const ids = [...batch.keys()];
    mark(ids, 'saving');
    try {
      const r = await withTimeout(saveInventoryCountsAction({ inventoryId, counts: [...batch.values()] }), SUBMIT_TIMEOUT_MS);
      if (r.ok) {
        mark(ids, 'saved');
        return true;
      }
      if (!('crash' in r) && !r.error.fields) setFailure(r.error.messageKey);
    } catch {
      // нет сети — строки «Не сохранено», число не потеряно и уйдёт повтором
    }
    mark(ids, 'failed');
    batch.forEach((c, id) => { if (!pending.current.has(id)) pending.current.set(id, c); });
    return false;
  }, [inventoryId, mark, setFailure]);

  const queue = useCallback((count: InventoryCountInput, now: boolean) => {
    pending.current.set(count.productId, count);
    if (timer.current) clearTimeout(timer.current);
    timer.current = now ? null : setTimeout(() => void flush(), SAVE_DELAY_MS);
    if (now) void flush();
  }, [flush]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return { flush, queue };
}
