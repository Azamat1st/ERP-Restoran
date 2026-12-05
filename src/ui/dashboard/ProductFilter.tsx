'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { Pickable } from '@/ui/kit/SearchPicker';
import { ProductPicker } from '@/ui/kit/ProductPicker';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';

/** «Товар» — поиск по части названия; выбор сужает всю панель (§12). */
export function ProductFilter({ products, selected, pickHref, clearHref }: { products: Pickable[]; selected: string | null;
  pickHref: string; clearHref: string }) {
  const t = useTranslations();
  const router = useRouter();
  return (
    <div className="space-y-2 text-base">
      <span>{t('dashboard.filter.product')}: <strong>{selected ?? t('dashboard.filter.allProducts')}</strong></span>
      {selected ? <button type="button" className={SECONDARY_BUTTON} onClick={() => router.push(clearHref)}>{t('dashboard.filter.clearProduct')}</button>
        : <ProductPicker products={products} onPick={(p) => router.push(`${pickHref}${pickHref.includes('?') ? '&' : '?'}product=${p.id}`)} />}
    </div>
  );
}
