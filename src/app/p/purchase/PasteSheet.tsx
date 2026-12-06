'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { Product } from '@/domain/catalog/types';
import type { Id, Locale, Money } from '@/domain/platform/types';
import { parsePaste, pasteLine, type PasteResult, type PasteRow } from '@/domain/purchasing/paste';
import { formatMoney } from '@/i18n/format';
import { ProductPicker } from '@/ui/kit/ProductPicker';
import { Sheet } from '@/ui/kit/Sheet';
import { Tag } from '@/ui/kit/Tag';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON, type Tone } from '@/ui/kit/tone';

export type PastedLine = { productId: Id; qtyText: string; price: Money | null; pricePasted: boolean };
/** Решение пользователя по строке: выбранный вручную товар или «пропустить». */
type Pick = Id | 'skip';
type RowStatus = PasteRow['match']['status'] | 'picked' | 'skip';
type Props = { open: boolean; onClose: () => void; products: Product[]; room: number; currencySymbol: string; onAdd: (lines: PastedLine[]) => void };

const TONE: Record<RowStatus, Tone> = { found: 'ok', picked: 'ok', check: 'warn', choose: 'warn', notFound: 'bad', skip: 'neutral' };
/** Товар строки: решение пользователя, иначе сопоставление «найдено» / «проверьте»; null — ещё не выбран. */
const chosenOf = (row: PasteRow, pick: Pick | undefined): Pick | null =>
  pick ?? (row.match.status === 'found' || row.match.status === 'check' ? row.match.productId : null);
const statusOf = (row: PasteRow, pick: Pick | undefined): RowStatus => (pick === 'skip' ? 'skip' : pick ? 'picked' : row.match.status);
const withoutKey = (picks: Record<number, Pick>, i: number) => Object.fromEntries(Object.entries(picks).filter(([k]) => Number(k) !== i));

/** «Вставить из таблицы» (R39): текст из Excel → строки со статусами → выбор товара вручную → «Добавить строки» в открытую форму. */
export function PasteSheet({ open, onClose, products, room, currencySymbol, onAdd }: Props) {
  const t = useTranslations('purchasing.ui');
  const [text, setText] = useState('');
  const [result, setResult] = useState<PasteResult | null>(null);
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const rows = result?.rows ?? [];
  const chosen = rows.map((row, i) => chosenOf(row, picks[i]));
  const left = chosen.filter((c) => c === null).length;
  const ready = rows.flatMap((row, i): PastedLine[] => {
    const product = byId.get(chosen[i] ?? '');
    if (!product) return [];
    const line = pasteLine(row, product);
    return [{ productId: product.id, qtyText: line.qtyText, price: line.price, pricePasted: line.pricePasted }];
  });

  function parse() {
    setResult(parsePaste(text, products, { room, currencySymbol }));
    setPicks({});
  }
  function add() {
    onAdd(ready);
    setText('');
    setResult(null);
    setPicks({});
    onClose();
  }

  const footer = result && rows.length > 0 && (
    <div className="space-y-2">
      {left > 0 && <p className="text-small text-ink-muted">{t('paste.left', { count: left })}</p>}
      <button type="button" className={PRIMARY_BUTTON} disabled={left > 0 || ready.length === 0} onClick={add}>{t('paste.add')}</button>
    </div>
  );
  return (
    <Sheet open={open} onClose={onClose} title={t('paste.title')} footer={footer}>
      <div className="space-y-4">
        <label className="block space-y-2">
          <span className="block text-body font-semibold">{t('paste.field')}</span>
          <span className="block text-small text-ink-muted">{t('paste.hint')}</span>
          <textarea name="paste" className={INPUT} rows={5} value={text} data-autofocus onChange={(e) => setText(e.target.value)} />
        </label>
        <button type="button" className={SECONDARY_BUTTON} disabled={text.trim() === ''} onClick={parse}>{t('paste.parse')}</button>
        {result?.headerSkipped && <p className="text-body text-ink-muted">{t('paste.headerSkipped')}</p>}
        {result && rows.length === 0 && <p className="text-body text-ink-muted">{t('paste.empty')}</p>}
        {result && result.overflow > 0 && <p className="text-body text-red-text">{t('paste.overflow', { count: result.overflow, max: room })}</p>}
        <ul className="space-y-3">
          {rows.map((row, i) => (
            <PasteRowItem key={row.line} index={i} row={row} pick={picks[i]} chosen={chosen[i]} products={products} byId={byId} currencySymbol={currencySymbol}
              onPick={(value) => setPicks((p) => ({ ...p, [i]: value }))} onUnskip={() => setPicks((p) => withoutKey(p, i))} />
          ))}
        </ul>
      </div>
    </Sheet>
  );
}

type RowProps = { index: number; row: PasteRow; pick: Pick | undefined; chosen: Pick | null; products: Product[]; byId: Map<Id, Product>; currencySymbol: string;
  onPick: (value: Pick) => void; onUnskip: () => void };

/** Строка вставки: имя из таблицы, статус, выбранный товар с количеством и ценой, ошибки ввода, выбор и «пропустить». */
function PasteRowItem({ index, row, pick, chosen, products, byId, currencySymbol, onPick, onUnskip }: RowProps) {
  const t = useTranslations('purchasing.ui');
  const tr = useTranslations();
  const locale = useLocale() as Locale;
  const [editing, setEditing] = useState(false);
  const product = chosen && chosen !== 'skip' ? byId.get(chosen) : undefined;
  const line = product ? pasteLine(row, product) : null;
  const status = statusOf(row, pick);
  const choose = (value: Pick) => { setEditing(false); onPick(value); };
  const facts = product && line ? [t('paste.product', { name: product.name }),
    line.qty !== null ? `${line.qtyText} ${tr(`common.unit.${product.baseUnit}`)}` : null,
    line.price !== null ? formatMoney(line.price, { locale, symbol: currencySymbol }) : null].filter(Boolean).join(' · ') : null;
  return (
    <li className="space-y-2 rounded-card border border-line p-3" data-testid={`paste-row-${index}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-body font-semibold">{row.name}</span>
        <Tag tone={TONE[status]}>{t(`paste.status.${status}`)}</Tag>
      </div>
      {facts && <p className="text-body">{facts}</p>}
      {line?.errors.qty && <p className="text-small text-red-text">{t('paste.errQty', { error: tr(line.errors.qty) })}</p>}
      {line?.errors.price && <p className="text-small text-red-text">{t('paste.errPrice', { error: tr(line.errors.price) })}</p>}
      {chosen === null && row.match.status === 'choose' && (
        <div className="flex flex-wrap gap-2">
          {row.match.candidates.map((id) => (
            <button key={id} type="button" className={SECONDARY_BUTTON} onClick={() => choose(id)}>{byId.get(id)?.name}</button>
          ))}
        </div>
      )}
      {(editing || (chosen === null && row.match.status === 'notFound')) && <ProductPicker products={products} onPick={(p) => choose(p.id)} />}
      <div className="flex flex-wrap gap-2">
        {product && !editing && <button type="button" className={SECONDARY_BUTTON} onClick={() => setEditing(true)}>{t('form.change')}</button>}
        {chosen === 'skip'
          ? <button type="button" className={SECONDARY_BUTTON} onClick={onUnskip}>{t('paste.unskip')}</button>
          : <button type="button" className={SECONDARY_BUTTON} onClick={() => choose('skip')}>{t('paste.skip')}</button>}
      </div>
    </li>
  );
}
