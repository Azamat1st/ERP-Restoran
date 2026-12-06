'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { InventoryResult } from '@/domain/movement/types';
import type { BaseUnit, Id, Qty } from '@/domain/platform/types';
import { formatMoney, formatQty } from '@/i18n/format';
import { resolveLocale } from '@/i18n/locale';
import { Screen } from '@/ui/kit/Screen';
import { SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { useViewer } from '@/ui/kit/viewer';
import { CancelPanel } from './CancelPanel';

export type MarketPoint = { locationId: Id };

/** Кто видит ссылку на отчёт «Ревизии Маркета»: его `access` — учредитель и гл. бухгалтер. */
const REPORT_ROLES = new Set(['admin', 'chief_accountant']);

/**
 * Итог ревизии Маркета (решение 2 части A2B, истории 4–6): первая — «Начальные остатки»; дальше разница — «Продано и потеряно»:
 * «ушло» и «больше, чем по учёту», без тревоги. Суммы приходят только ролям с деньгами (`soldValue`, `surplusValue`, `value`).
 */
export function MarketResult({ result, point, currencySymbol, adminCancel, onCancelled }: { result: InventoryResult; point: MarketPoint;
  currencySymbol: string; adminCancel: boolean; onCancelled: () => void }) {
  const t = useTranslations('movement.inventory.ui');
  const tc = useTranslations('common.unit');
  const role = useViewer()?.role;
  const locale = resolveLocale(useLocale());
  const fmt = (qty: Qty, unit: BaseUnit) => `${formatQty(Math.abs(qty), locale)} ${tc(unit)}`;
  const money = (v: number) => formatMoney(Math.abs(v), { locale, symbol: currencySymbol });
  const opening = result.kind === 'opening';
  const changed = opening ? [] : result.lines.filter((l) => l.diff !== 0);
  const gone = changed.filter((l) => l.diff < 0).length;
  const headline = opening ? t('result.opening') : changed.length === 0 ? t('result.match') : t('market.sold');
  return (
    <Screen titleKey="movement.inventory.ui.market.resultTitle" titleValues={{ number: result.number }}
      primaryAction={{ labelKey: 'common.action.toHome', href: '/l' }}>
      <div className="space-y-4">
        <p role="status" className={`rounded-card border p-4 text-h2 font-semibold ${TONE_CLASSES[changed.length === 0 ? 'ok' : 'warn']}`}>{headline}</p>
        {changed.length > 0 && (
          <div className="space-y-1 text-body">
            <p className="font-medium">{t('market.gone', { count: gone })}</p>
            <p className="font-medium">{t('market.more', { count: changed.length - gone })}</p>
            <p className="text-ink-muted">{t('market.noAlert')}</p>
          </div>
        )}
        {result.blanksKept > 0 && <p className="text-body text-ink-muted">{t('result.blanksKept', { count: result.blanksKept })}</p>}
        {result.movementsDuringCount > 0 && (
          <p className={`rounded-control border p-3 text-body ${TONE_CLASSES.warn}`}>{t('result.movements', { count: result.movementsDuringCount })}</p>
        )}
        <ul className="space-y-2">
          {(opening ? result.lines : changed).map((l) => (
            <li key={l.productId} className="space-y-1 rounded-card border border-line bg-white p-3">
              <p className="text-h2 font-semibold">{l.productName}</p>
              <p className="text-body">{t('result.counted', { qty: fmt(l.counted, l.unit) })}</p>
              {!opening && <p className="text-body font-medium">{t(l.diff < 0 ? 'market.lineGone' : 'market.lineMore', { qty: fmt(l.diff, l.unit) })}</p>}
              {!opening && l.value !== null && l.value !== 0 && <p className="text-body">{t('result.value', { value: money(l.value) })}</p>}
            </li>
          ))}
        </ul>
        {result.soldValue !== null && result.soldValue > 0 && <p className="text-body font-medium">{t('market.goneTotal', { value: money(result.soldValue) })}</p>}
        {result.surplusValue !== null && result.surplusValue > 0 && <p className="text-body font-medium">{t('market.moreTotal', { value: money(result.surplusValue) })}</p>}
        {!opening && role && REPORT_ROLES.has(role) && (
          <Link href={`/a/reports/market_revisions?location=${point.locationId}`} className={`${SECONDARY_BUTTON} w-full`}>{t('market.compare')}</Link>
        )}
        {adminCancel && <CancelPanel inventoryId={result.inventoryId} reasonRequired onDone={onCancelled} />}
      </div>
    </Screen>
  );
}
