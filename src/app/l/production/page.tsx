import { getSettings, listProducts } from '@/domain/catalog';
import { getLocationHome } from '@/domain/movement';
import { listRecipes } from '@/domain/production';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { toSheetProduct } from '../receive/products';
import { ProductionForm } from './ProductionForm';

/** Выпуск по рецепту (часть A1, решение 9): только производственный цех — рецепт, «Сколько сделали», сырьё по норме с правкой факта. */
export default async function ProductionPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [home, recipes, products, settings] = await Promise.all([getLocationHome(ctx), listRecipes(ctx, { activeOnly: true }),
    listProducts(ctx, { activeOnly: true }), getSettings()]);
  if (!home.ok || home.data.location.type !== 'cex' || home.data.location.cexKind !== 'production' || !recipes.ok) return <NoAccess />;
  if (!products.ok) throw new Error(`production products: ${products.error.code}`);
  return <ProductionForm recipes={recipes.data} products={products.data.map(toSheetProduct)} currencySymbol={settings.currencySymbol}
    workers={home.data.workers.map((w) => ({ id: w.id, name: w.fullName }))} />;
}
