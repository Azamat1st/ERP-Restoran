import { getSettings, listProducts } from '@/domain/catalog';
import { listOpenBatches } from '@/domain/production';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { CuttingForm } from './CuttingForm';
import { toCuttingProduct } from './model';

/** Разделка (часть A1, решение 9): только мясной цех — партии сырья, части по весу, живая сводка отхода. Форма → «Записано». */
export default async function CuttingPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [batches, products, settings] = await Promise.all([listOpenBatches(ctx), listProducts(ctx, { activeOnly: true }), getSettings()]);
  if (!batches.ok) return <NoAccess />;
  if (!products.ok) throw new Error(`cutting products: ${products.error.code}`);
  return <CuttingForm batches={batches.data} products={products.data.filter((p) => p.baseUnit === 'kg').map(toCuttingProduct)}
    timeZone={settings.timezone} currencySymbol={settings.currencySymbol} tolerancePct={settings.thresholds.cuttingWasteTolerancePct} />;
}
