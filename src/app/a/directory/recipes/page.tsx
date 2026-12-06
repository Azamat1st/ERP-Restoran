import { getSettings, listProducts } from '@/domain/catalog';
import { listRecipes } from '@/domain/production';
import { toSheetProduct } from '@/app/l/receive/products';
import { adminCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { RecipesEditor } from './RecipesEditor';

/** Справочник рецептов (история 10, решение 9): учредитель заводит, правит, убирает и возвращает рецепты; форма — в `Sheet`. */
export default async function DirectoryRecipesPage() {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const [recipes, products, settings] = await Promise.all([listRecipes(ctx, {}), listProducts(ctx, { activeOnly: true }), getSettings()]);
  if (!recipes.ok) return <NoAccess />;
  if (!products.ok) throw new Error(`recipes products: ${products.error.code}`);
  return <RecipesEditor recipes={recipes.data} products={products.data.map(toSheetProduct)} currencySymbol={settings.currencySymbol} />;
}
