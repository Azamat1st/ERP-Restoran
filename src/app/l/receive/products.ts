// Товар для листа приёмки: только то, что нужно полю количества (без цен и источников). Безопасно и для сервера, и для браузера.
import type { PackUnit, Product } from '@/domain/catalog/types';
import type { BaseUnit, Id } from '@/domain/platform/types';

export type SheetProduct = { id: Id; name: string; baseUnit: BaseUnit; packUnits: PackUnit[]; hasPieces: boolean };

export const toSheetProduct = (p: Product): SheetProduct =>
  ({ id: p.id, name: p.name, baseUnit: p.baseUnit, packUnits: p.packUnits, hasPieces: p.hasPieces });
