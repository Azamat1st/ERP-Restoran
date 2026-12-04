import { getSettings, listProducts } from '@/domain/catalog';
import { getBlindSheet, getComparison, getInvoiceSheet } from '@/domain/receiving';
import { currentCtx } from '@/ui/identity/server';
import { InvoiceForm } from '../InvoiceForm';
import { toSheetProduct } from '../products';
import { ReceiveError } from '../ReceiveError';
import { ResultView } from '../ResultView';
import { BlindSheetForm } from './BlindSheetForm';

type Props = { params: Promise<{ documentId: string }>; searchParams: Promise<{ receipt?: string | string[] }> };

/** Приёмка (§13, не больше 3 экранов): слепой лист → (накладная) → результат; шаг после подсчёта — по ?receipt=<id приёмки>. */
export default async function ReceivePage({ params, searchParams }: Props) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [{ documentId }, query, settings] = await Promise.all([params, searchParams, getSettings()]);
  const receiptId = typeof query.receipt === 'string' ? query.receipt : null;
  if (receiptId) {
    const invoice = await getInvoiceSheet(ctx, { receiptId });
    if (invoice.ok) return <InvoiceForm sheet={invoice.data} currencySymbol={settings.currencySymbol} />;
    if (invoice.error.code !== 'CONFLICT') return <ReceiveError error={invoice.error} timeZone={settings.timezone} />;
    const comparison = await getComparison(ctx, { receiptId });
    if (!comparison.ok) return <ReceiveError error={comparison.error} timeZone={settings.timezone} />;
    return <ResultView comparison={comparison.data} currencySymbol={settings.currencySymbol} />;
  }
  const [sheet, products] = await Promise.all([getBlindSheet(ctx, { documentId }), listProducts(ctx, { activeOnly: true })]);
  if (!sheet.ok) return <ReceiveError error={sheet.error} timeZone={settings.timezone} />;
  if (!products.ok) throw new Error(`receive sheet products: ${products.error.code}`);
  return <BlindSheetForm sheet={sheet.data} products={products.data.map(toSheetProduct)} />;
}
