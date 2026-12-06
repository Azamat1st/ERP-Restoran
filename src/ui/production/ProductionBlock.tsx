import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { DocumentView } from '@/domain/ledger';
import type { Ctx, Locale } from '@/domain/platform/types';
import { getProductionSummary } from '@/domain/production';
import { formatMoney, formatQty } from '@/i18n/format';

/**
 * Сводка выпуска по рецепту на карточке документа (R10, решение 5.3): что и сколько выпустили, кто делал, по каждой строке сырья
 * «взяли · норма» (норма — из снимка события `created`); себестоимость и «нет цены у …» — только ролям с деньгами товара (их отдаёт домен).
 */
export async function ProductionBlock({ ctx, doc }: { ctx: Ctx; doc: DocumentView }) {
  if (doc.type !== 'production') return null;
  const [r, t, tu, locale, settings] = await Promise.all([getProductionSummary(ctx, { documentId: doc.id }), getTranslations('production.run.card'),
    getTranslations('common.unit'), getLocale() as Promise<Locale>, getSettings()]);
  if (!r.ok || r.data.kind !== 'production') {
    return <p className="mt-5 text-body text-ink-muted" data-testid="production-summary-failed">{t('loadFailed')}</p>;
  }
  const s = r.data;
  const qty = (v: number, unit: string) => `${formatQty(v, locale)} ${tu(unit)}`;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const costs: Array<[string, number]> = [
    ...(s.totalCost !== undefined && s.totalCost !== null ? [[t('totalCost'), s.totalCost] as [string, number]] : []),
    ...(s.unitCost !== undefined && s.unitCost !== null ? [[t('unitCost'), s.unitCost] as [string, number]] : []),
  ];
  return (
    <section className="mt-5 space-y-3" data-testid="production-summary">
      <h2 className="text-h2">{t('title')}</h2>
      <p className="text-body font-semibold">{s.productName} — {t('output', { qty: qty(s.outputQty, s.unit) })}</p>
      {s.workerName && <p className="text-body">{t('worker', { name: s.workerName })}</p>}
      <ul className="space-y-2">
        {s.lines.map((l) => (
          <li key={l.productId} className="flex items-start justify-between gap-3 rounded-card border border-line bg-white p-3">
            <span className="min-w-0">
              <span className="block text-body font-semibold">{l.productName}</span>
              <span className="block text-small text-ink-muted">
                {l.normQty === null ? t('lineFactNoNorm', { qty: qty(l.qty, l.unit) }) : t('lineFact', { qty: qty(l.qty, l.unit), norm: qty(l.normQty, l.unit) })}
              </span>
            </span>
            {l.unitCost !== undefined && l.unitCost !== null && <span className="shrink-0 text-small font-semibold tabular-nums">{money(l.unitCost)}</span>}
          </li>
        ))}
      </ul>
      {costs.map(([label, value]) => (
        <p key={label} className="text-body">{label}: <span className="font-semibold tabular-nums">{money(value)}</span></p>
      ))}
      {s.missingPrice && s.missingPrice.length > 0 && <p className="text-body text-ink-muted">{t('noPrice', { names: s.missingPrice.join(', ') })}</p>}
    </section>
  );
}
