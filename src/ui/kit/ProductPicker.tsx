'use client';

import type { Id } from '@/domain/platform/types';
import { type Pickable, SearchPicker } from './SearchPicker';

/** Выбор товара: 8 частых сверху, поиск по части названия на устройстве. */
export function ProductPicker<T extends Pickable>(props: { products: T[]; frequentIds?: Id[]; onPick: (product: T) => void; onCreateNew?: (name: string) => void }) {
  return (
    <SearchPicker
      items={props.products}
      topIds={props.frequentIds}
      topLabelKey="picker.frequent"
      placeholderKey="picker.searchProduct"
      onPick={props.onPick}
      onCreateNew={props.onCreateNew}
    />
  );
}
