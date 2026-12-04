'use client';

import type { Id } from '@/domain/platform/types';
import { type Pickable, SearchPicker } from './SearchPicker';

/** Выбор поставщика: недавние сверху, поиск по части названия на устройстве. */
export function SupplierPicker<T extends Pickable>(props: { suppliers: T[]; recentIds?: Id[]; onPick: (supplier: T) => void; onCreateNew?: (name: string) => void }) {
  return (
    <SearchPicker
      items={props.suppliers}
      topIds={props.recentIds}
      topLabelKey="picker.recent"
      placeholderKey="picker.searchSupplier"
      onPick={props.onPick}
      onCreateNew={props.onCreateNew}
    />
  );
}
