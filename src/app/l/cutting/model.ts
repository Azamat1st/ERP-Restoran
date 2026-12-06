// Данные экрана разделки: товар формы и ключ партии. Без React и без базы — безопасно и для сервера, и для браузера.
import type { Product } from '@/domain/catalog/types';
import type { Id } from '@/domain/platform/types';
import type { OpenBatch } from '@/domain/production/types';
import type { SheetProduct } from '../receive/products';

/** Товар формы разделки: только в кг, без упаковок и штук — сырьё и части вводятся весом (команда принимает кг). */
export type CuttingProduct = SheetProduct & { cutFromProductId: Id | null; yieldPct: number | null };

export const toCuttingProduct = (p: Product): CuttingProduct => ({ id: p.id, name: p.name, baseUnit: p.baseUnit, packUnits: [], hasPieces: false,
  cutFromProductId: p.cutFromProductId ?? null, yieldPct: p.yieldPct ?? null });

/** Партия — пара (приёмка, товар); «без партии» — по товару. */
export const batchKey = (b: OpenBatch): string => `${b.receiptId ?? 'none'}:${b.productId}`;

/** Части сырья из справочника («Из какого сырья» = это сырьё) — подставляются в форму. */
export const partsOf = (products: readonly CuttingProduct[], rawProductId: Id): CuttingProduct[] =>
  products.filter((p) => p.cutFromProductId === rawProductId);

/** Нормы выхода всех частей сырья — для нормы отхода (та же выборка, что у команды: активные части). */
export const normYieldsOf = (products: readonly CuttingProduct[], rawProductId: Id): number[] =>
  partsOf(products, rawProductId).flatMap((p) => (p.yieldPct === null ? [] : [p.yieldPct]));
