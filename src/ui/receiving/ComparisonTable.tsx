'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { BaseUnit, Locale } from '@/domain/platform/types';
import type { Comparison, ComparisonLine } from '@/domain/receiving/types';
import { formatMoney, formatQty } from '@/i18n/format';
import { type Tone, TONE_CLASSES } from '@/ui/kit/tone';
import { LineReason, ReasonsFooter, useReasonDraft } from './Reasons';

/** Цвет строки (§13): вне допуска — красный, разница в допуске — жёлтый, сошлось — зелёный. */
export function lineTone(line: ComparisonLine): Tone {
  if (!line.withinTolerance) return 'bad';
  return (line.diff ?? 0) !== 0 || (line.diffPieces ?? 0) !== 0 ? 'warn' : 'ok';
}

type Props = { comparison: Comparison; currencySymbol: string };

/**
 * Сравнение приёмки (§9): заказано / ожидалось / пришло / разница по товару; сумма — только если сервер её отдал (админ, закупщик).
 * Под строкой вне допуска — причина расхождения (R31). Выбор живёт, пока то же расхождение: пересчёт даёт новое — и чистый выбор.
 */
export function ComparisonTable(props: Props) {
  return <ComparisonList key={props.comparison.discrepancyId ?? props.comparison.receiptId} {...props} />;
}

function ComparisonList({ comparison, currencySymbol }: Props) {
  const t = useTranslations();
  const draft = useReasonDraft(comparison);
  const locale = useLocale() as Locale;
  const qty = (value: number, unit: BaseUnit, pieces: number | null, signed = false) => {
    const sign = signed && value > 0 ? '+' : '';
    const main = `${sign}${formatQty(value, locale)} ${t(`common.unit.${unit}`)}`;
    if (pieces === null) return main;
    return `${main} · ${signed && pieces > 0 ? '+' : ''}${t('receiving.ui.table.pieces', { n: pieces })}`;
  };
  return (
    <div className="space-y-3">
    <ul className="space-y-3" aria-label={t('receiving.ui.result.title', { number: comparison.incomingNumber })}>
      {comparison.lines.map((line) => {
        const tone = lineTone(line);
        return (
          <li key={line.productId} data-tone={tone} className={`rounded-card border p-3 ${TONE_CLASSES[tone]}`}>
            <p className="text-h2 font-semibold">{line.productName}</p>
            {line.expected === null || line.diff === null ? (
              // D06: до пересчёта принимающая сторона не видит, сколько ожидалось, — только что пришло и что строка расходится.
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-body">
                <Cell label={t('receiving.ui.table.received')} value={qty(line.received, line.unit, line.receivedPieces)} />
                <Cell label={t('receiving.ui.table.diff')} value={t('receiving.ui.table.recountHint')} strong />
              </dl>
            ) : (
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-body sm:grid-cols-5">
              <Cell label={t('receiving.ui.table.ordered')} value={line.ordered === null ? '—' : qty(line.ordered, line.unit, null)} />
              <Cell label={t('receiving.ui.table.expected')} value={qty(line.expected, line.unit, line.expectedPieces)} />
              <Cell label={t('receiving.ui.table.received')} value={qty(line.received, line.unit, line.receivedPieces)} />
              <Cell label={t('receiving.ui.table.diff')} value={qty(line.diff, line.unit, line.diffPieces, true)} strong />
              {line.value !== null && (
                <Cell label={t('receiving.ui.table.value')} value={formatMoney(line.value, { locale, symbol: currencySymbol })} />
              )}
            </dl>
            )}
            {!line.withinTolerance && <LineReason line={line} draft={draft} />}
          </li>
        );
      })}
    </ul>
    <ReasonsFooter comparison={comparison} draft={draft} />
    </div>
  );
}

function Cell({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-small opacity-80">{label}</dt>
      <dd className={strong ? 'font-semibold' : undefined}>{value}</dd>
    </div>
  );
}
