// Разделка: команда принимает сырьё и части только в кг — форма не даёт выбрать упаковку или штуки, иначе «1 туша» ушла бы как 1 кг.
import { describe, expect, it } from 'vitest';
import type { Product } from '@/domain/catalog/types';
import { toCuttingProduct } from './model';

const CARCASS: Product = { id: '00000000-0000-4000-8000-000000000001', name: 'Туша', group: null, baseUnit: 'kg',
  packUnits: [{ name: 'туша', factor: 20 }], isMeat: true, hasPieces: true, supplyLocationId: null, isActive: true, needsReview: false,
  cutFromProductId: null, yieldPct: null };

describe('товар формы разделки', () => {
  it('только в кг: упаковки и штуки товара в поле веса не попадают', () => {
    const p = toCuttingProduct(CARCASS);
    expect([p.baseUnit, p.packUnits, p.hasPieces]).toEqual(['kg', [], false]);
  });
});
