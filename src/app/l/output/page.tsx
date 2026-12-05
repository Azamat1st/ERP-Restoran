import { getSettings, listProducts } from '@/domain/catalog';
import { getLocationHome } from '@/domain/movement';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { toSheetProduct } from '../receive/products';
import { StockOpForm } from '../write-off/StockOpForm';

/** Выпуск (§10, история 71): только цех; «что получилось и сколько», кто делал — по желанию. Форма → «Записано». */
export default async function OutputPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [home, products, settings] = await Promise.all([getLocationHome(ctx), listProducts(ctx, { activeOnly: true }), getSettings()]);
  if (!home.ok || home.data.location.type !== 'cex') return <NoAccess />;
  if (!products.ok) throw new Error(`output products: ${products.error.code}`);
  return <StockOpForm kind="output" products={products.data.map(toSheetProduct)} timeZone={settings.timezone}
    workers={home.data.workers.map((w) => ({ id: w.id, name: w.fullName }))} />;
}
