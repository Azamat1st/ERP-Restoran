'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { InventoryResult, InventorySheet } from '@/domain/movement/types';
import type { BaseUnit, Qty } from '@/domain/platform/types';
import { formatMoney, formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { Screen } from '@/ui/kit/Screen';
import { TONE_CLASSES } from '@/ui/kit/tone';
import { CancelPanel } from './CancelPanel';

type Fmt = (qty: Qty, unit: BaseUnit) => string;

function useFmt(): { fmt: Fmt; signed: Fmt; locale: ReturnType<typeof resolveLocale> } {
  const tc = useTranslations('common.unit');
  const locale = resolveLocale(useLocale());
  const fmt: Fmt = (qty, unit) => `${formatQty(qty, locale)} ${tc(unit)}`;
  return { fmt, signed: (qty, unit) => `${qty > 0 ? '+' : ''}${fmt(qty, unit)}`, locale };
}

/** Итог «Завершить»: первая — «Начальные остатки» без плюсов и минусов; обычная — разница по строкам (деньги — только админу). */
export function Result({ result, currencySymbol, adminCancel, onCancelled }: { result: InventoryResult; currencySymbol: string;
  adminCancel: boolean; onCancelled: () => void }) {
  const t = useTranslations('movement.inventory.ui.result');
  const { fmt, signed, locale } = useFmt();
  const money = (v: number) => formatMoney(Math.abs(v), { locale, symbol: currencySymbol });
  const opening = result.kind === 'opening';
  const changed = result.lines.filter((l) => l.diff !== 0 || (l.diffPieces ?? 0) !== 0);
  const shortage = changed.filter((l) => l.diff < 0 || (l.diffPieces ?? 0) < 0).length;
  const headline = opening ? t('opening') : changed.length === 0 ? t('match') : t('diff', { count: changed.length });
  const shown = opening ? result.lines : changed;
  return (
    <Screen titleKey="movement.inventory.ui.resultTitle" titleValues={{ number: result.number }}
      primaryAction={{ labelKey: 'common.action.toHome', href: '/l' }}>
      <div className="space-y-4">
        <p role="status" className={`rounded-card border p-4 text-h2 font-semibold ${TONE_CLASSES[opening || changed.length === 0 ? 'ok' : 'bad']}`}>
          {headline}
        </p>
        {!opening && shortage > 0 && <p className="text-body">{t('alertRaised')}</p>}
        {result.blanksKept > 0 && <p className="text-body text-ink-muted">{t('blanksKept', { count: result.blanksKept })}</p>}
        {result.movementsDuringCount > 0 && (
          <p className={`rounded-control border p-3 text-body ${TONE_CLASSES.warn}`}>{t('movements', { count: result.movementsDuringCount })}</p>
        )}
        <ul className="space-y-2">
          {shown.map((l) => (
            <li key={l.productId} data-tone={opening ? undefined : l.diff < 0 ? 'bad' : 'warn'}
              className={`space-y-1 rounded-card border p-3 ${opening ? 'border-line bg-white' : TONE_CLASSES[l.diff < 0 ? 'bad' : 'warn']}`}>
              <p className="text-h2 font-semibold">{l.productName}</p>
              <p className="text-body">{t('counted', { qty: fmt(l.counted, l.unit) })}</p>
              {!opening && <p className="text-body font-medium">{t('difference', { qty: signed(l.diff, l.unit) })}</p>}
              {!opening && l.diffPieces !== null && l.diffPieces !== 0 && <p className="text-body">{t('pieces', { count: l.diffPieces })}</p>}
              {!opening && l.value !== null && l.value !== 0 && <p className="text-body">{t('value', { value: money(l.value) })}</p>}
            </li>
          ))}
        </ul>
        {result.shortageValue !== null && result.shortageValue > 0 && <p className="text-body font-medium">{t('shortageTotal', { value: money(result.shortageValue) })}</p>}
        {result.surplusValue !== null && result.surplusValue > 0 && <p className="text-body font-medium">{t('surplusTotal', { value: money(result.surplusValue) })}</p>}
        {adminCancel && <CancelPanel inventoryId={result.inventoryId} reasonRequired onDone={onCancelled} />}
      </div>
    </Screen>
  );
}

/** Завершённая или отменённая инвентаризация по ссылке ?id=: посчитанное; админ отменяет завершённую с причиной. */
export function Closed({ sheet, authorName, adminCancel, onCancelled }: { sheet: InventorySheet; authorName: string; adminCancel: boolean;
  onCancelled: () => void }) {
  const t = useTranslations('movement.inventory.ui');
  const tc = useTranslations('common');
  const { fmt } = useFmt();
  return (
    <Screen titleKey={sheet.kind === 'shelf_count' ? 'movement.inventory.ui.market.sheetTitle' : 'movement.inventory.ui.sheetTitle'} titleValues={{ number: sheet.number }} backHref="/l">
      <div className="space-y-4">
        <p role="status" className={`rounded-card border p-4 text-h2 font-semibold ${TONE_CLASSES.neutral}`}>
          {tc(`docKind.${sheet.kind}`)} · {tc(`docStatus.${sheet.status}`)}
        </p>
        <p className="text-body text-ink-muted">{t('author', { name: authorName })}</p>
        <ul className="space-y-2">
          {sheet.lines.filter((l) => l.qty !== null).map((l) => (
            <li key={l.productId} className="rounded-card border border-line bg-white p-3 text-body">
              <span className="font-semibold">{l.productName}</span> — {fmt(l.qty!, l.unit)}
            </li>
          ))}
        </ul>
        {adminCancel && sheet.status === 'finished' && <CancelPanel inventoryId={sheet.inventoryId} reasonRequired onDone={onCancelled} />}
      </div>
    </Screen>
  );
}
