import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { DocumentView } from '@/domain/ledger';
import type { Ctx, Locale } from '@/domain/platform/types';
import { getProductionSummary } from '@/domain/production';
import { formatMoney, formatQty } from '@/i18n/format';
import { Tag } from '@/ui/kit/Tag';
import { signedNumber } from './format';

/**
 * Сводка разделки на карточке документа (R06, R07, решение 4.8): партия, отход и норма отхода, отклонение (выше допуска — красный тег),
 * по каждой части «факт % · норма %»; себестоимость за кг и стоимость отхода — только ролям с деньгами товара (их отдаёт домен).
 */
export async function CuttingBlock({ ctx, doc }: { ctx: Ctx; doc: DocumentView }) {
  if (doc.type !== 'cutting') return null;
  const [r, t, tu, locale, settings] = await Promise.all([getProductionSummary(ctx, { documentId: doc.id }), getTranslations('production.cutting'),
    getTranslations('common.unit'), getLocale() as Promise<Locale>, getSettings()]);
  if (!r.ok || r.data.kind !== 'cutting') {
    return <p className="mt-5 text-body text-ink-muted" data-testid="cutting-summary-failed">{t('card.loadFailed')}</p>;
  }
  const s = r.data;
  const num = (v: number) => formatQty(v, locale);
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  return (
    <section className="mt-5 space-y-3" data-testid="cutting-summary">
      <h2 className="text-h2">{t('card.title')}</h2>
      <p className="text-body">{s.receiptNumber === null ? t('noBatch') : t('card.batch', { number: s.receiptNumber })}</p>
      <p className="text-body">{t('card.waste', { qty: `${num(s.wasteQty)} ${tu('kg')}`, pct: num(s.wastePct) })}</p>
      <p className="text-body">{s.normWastePct === null ? t('noNorms') : t('card.norm', { pct: num(s.normWastePct) })}</p>
      {s.deviation !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <Tag tone={s.overTolerance ? 'bad' : 'ok'}>{t('card.deviation', { value: signedNumber(s.deviation, num) })}</Tag>
          {s.overTolerance && <span className="text-small text-ink-muted">{t('card.overTolerance', { pct: num(s.tolerancePct) })}</span>}
        </div>
      )}
      <ul className="space-y-2">
        {s.parts.map((p) => (
          <li key={p.productId} className="flex items-start justify-between gap-3 rounded-card border border-line bg-white p-3">
            <span className="min-w-0">
              <span className="block text-body font-semibold">{p.productName}</span>
              <span className="block text-small text-ink-muted">
                {p.normPct === null ? t('card.partFactNoNorm', { fact: num(p.factPct) }) : t('card.partFact', { fact: num(p.factPct), norm: num(p.normPct) })}
              </span>
            </span>
            {p.unitCost !== undefined && p.unitCost !== null && (
              <span className="shrink-0 text-right text-small">
                <span className="block text-ink-muted">{t('card.unitCost')}</span>
                <span className="block font-semibold tabular-nums">{money(p.unitCost)}</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      {s.wasteValue !== undefined && s.wasteValue !== null && (
        <p className="text-body">{t('card.wasteValue')}: <span className="font-semibold tabular-nums">{money(s.wasteValue)}</span></p>
      )}
    </section>
  );
}
