// Мир разделки (часть A1, «Швы для тестов»): части «Туши барана» с нормами выхода. В общий мир не входит — поплывут счётчики чужих тестов.
import { randomUUID } from 'node:crypto';
import { createProduct, updateProduct } from '@/domain/catalog';
import type { Id } from '@/domain/platform/types';
import type { World } from './world';

/** Нормы выхода частей, % от веса туши: баранина 70, кости 10 → норма отхода 20 %. */
export const MEAT_PART_YIELDS = { meat: 70, bones: 10 } as const;

export type MeatParts = { meat: Id; bones: Id };

/** «Баранина» мира становится частью «Туши барана», заводится вторая часть «Кости бараньи». Через команды справочника (учредитель). */
export async function setMeatParts(w: World): Promise<MeatParts> {
  const meat = await updateProduct(w.ctx.admin, { id: w.products.lambMeat, cutFromProductId: w.products.lambCarcass, yieldPct: MEAT_PART_YIELDS.meat });
  if (!meat.ok) throw new Error(`setMeatParts: ${JSON.stringify(meat.error)}`);
  const bones = await createProduct(w.ctx.admin, { idempotencyKey: randomUUID(), name: 'Кости бараньи', group: null, baseUnit: 'kg', packUnits: [],
    isMeat: true, hasPieces: false, supplyLocationId: w.loc.cex, cutFromProductId: w.products.lambCarcass, yieldPct: MEAT_PART_YIELDS.bones });
  if (!bones.ok) throw new Error(`setMeatParts: ${JSON.stringify(bones.error)}`);
  return { meat: w.products.lambMeat, bones: bones.data.id };
}
