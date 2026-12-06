// Данные экрана выпуска по рецепту: строки сырья по норме. Без React и без базы — безопасно и для сервера, и для браузера.
import type { Id } from '@/domain/platform/types';
import { normQtyOf, type RecipeView } from '@/domain/production/types';
import type { SheetProduct } from '../receive/products';

/** Товар строки: из справочника, а если товар уже неактивен — по строке рецепта (вводится в базовой единице). */
export const productOf = (products: readonly SheetProduct[], id: Id, name: string, unit: SheetProduct['baseUnit']): SheetProduct =>
  products.find((p) => p.id === id) ?? { id, name, baseUnit: unit, packUnits: [], hasPieces: false };

/** Норма строки рецепта на введённый выход: строка × выход / выход рецепта; выход не введён — норма на выход рецепта. */
export const normOf = (recipe: RecipeView, productId: Id, outputQty: number): number | null => {
  const line = recipe.lines.find((l) => l.productId === productId);
  if (!line) return null;
  return normQtyOf(line.qty, outputQty > 0 ? outputQty : recipe.outputQty, recipe.outputQty);
};
