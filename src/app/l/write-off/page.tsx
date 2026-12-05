import { getSettings, listProducts } from '@/domain/catalog';
import { getLocationHome } from '@/domain/movement';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { toSheetProduct } from '../receive/products';
import { StockOpForm } from './StockOpForm';

/** Списание (§10): любая точка, своя; причина и фото обязательны (§14). Форма → «Записано». */
export default async function WriteOffPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [home, products, settings] = await Promise.all([getLocationHome(ctx), listProducts(ctx, { activeOnly: true }), getSettings()]);
  if (!home.ok) return <NoAccess />;
  if (!products.ok) throw new Error(`write-off products: ${products.error.code}`);
  return <StockOpForm kind="writeOff" products={products.data.map(toSheetProduct)} timeZone={settings.timezone} />;
}
