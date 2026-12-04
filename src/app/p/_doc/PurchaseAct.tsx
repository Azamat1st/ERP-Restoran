import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { DocumentView } from '@/domain/ledger';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney, formatQty } from '@/i18n/format';
import { actRows } from './act';
import { PrintButton } from './PrintButton';

// При печати виден только акт: остальной экран (шапка, меню, вкладки) прячется.
const PRINT_CSS = `@media print {
  body * { visibility: hidden !important; }
  #purchase-act, #purchase-act * { visibility: visible !important; }
  #purchase-act { position: absolute; left: 0; top: 0; width: 100%; border: 0; }
  #purchase-act button { display: none !important; }
}`;

/** «Без чека» → документ показывается и печатается как «Акт закупки» (§8): продавец, товары, цены, сумма, закупщик, время.
 *  Показывать только при showsAct (видит цены, не слепой вид); итог — только если видны все суммы. */
export async function PurchaseAct({ doc }: { doc: DocumentView }) {
  const [t, tc, locale, settings] = await Promise.all([getTranslations('purchasing.doc.act'), getTranslations('common'), getLocale() as Promise<Locale>, getSettings()]);
  const money = (k: number) => formatMoney(k, { locale, symbol: settings.currencySymbol });
  const { rows, total } = actRows(doc.lines);
  const qty = (r: (typeof rows)[number]) => (r.qty === null ? '—' : `${formatQty(r.qty, locale)} ${tc(`unit.${r.unit}`)}`);
  return (
    <section id="purchase-act" aria-labelledby="purchase-act-title" className="space-y-3 rounded-xl border border-gray-300 bg-white p-4 text-base">
      <style>{PRINT_CSS}</style>
      <h2 id="purchase-act-title" className="text-xl font-bold">{t('title', { number: doc.number })}</h2>
      <p>{t('seller')}: <span className="font-semibold">{doc.from?.name ?? '—'}</span></p>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-gray-300 text-left">
            <th className="py-1 pr-2">{t('product')}</th><th className="py-1 pr-2">{t('qty')}</th><th className="py-1 pr-2">{t('price')}</th><th className="py-1">{t('sum')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-gray-200">
              <td className="py-1 pr-2">{r.name}</td><td className="py-1 pr-2 tabular-nums">{qty(r)}</td>
              <td className="py-1 pr-2 tabular-nums">{r.price === null ? '—' : money(r.price)}</td><td className="py-1 tabular-nums">{r.sum === null ? '—' : money(r.sum)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {total !== null && <p className="font-bold">{t('total')}: {money(total)}</p>}
      <p>{t('purchaser')}: {doc.author.name}</p>
      <p>{t('time')}: {formatDateTime(doc.createdAt, { locale, timeZone: settings.timezone })}</p>
      <PrintButton label={t('print')} />
    </section>
  );
}
