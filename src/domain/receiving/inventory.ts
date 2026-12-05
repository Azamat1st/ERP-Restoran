// Расхождения инвентаризации (§9, §10): та же таблица, что у приёмок, — отчёт «Плюсы и минусы» читает одно место.
// Внутренние функции (правило 3): зовёт movement в транзакции завершения и отмены инвентаризации.
import { and, eq, ne } from 'drizzle-orm';
import { discrepancies, discrepancyLines } from '@/db/schema';
import { recordEntityEvent, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Qty } from '@/domain/platform/types';

export type InventoryDifferenceLine = { productId: Id; expectedQty: Qty; countedQty: Qty; diffPieces: number | null; pricePerUnit: Money | null };

const QTY_SCALE = 1000;
/** Решение D10 для расхождения инвентаризации только с излишком («излишек принят»). */
export const SURPLUS_ACCEPTED = 'surplus_accepted' as const;
const round3 = (v: number) => Math.round(v * QTY_SCALE) / QTY_SCALE;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/**
 * Строки расхождения обычной инвентаризации по цене оценки (цена фиксируется сейчас и больше не меняется).
 * Разницы нет — расхождение не создаётся (null). Решения по нему — кнопки тревоги inventory_shortage (resolveDiscrepancy).
 */
export async function recordInventoryDifferences(tx: Tx, ctx: Ctx, args: { inventoryId: Id; locationId: Id; lines: InventoryDifferenceLine[] }):
  Promise<{ discrepancyId: Id | null }> {
  const lines = args.lines.map((l) => {
    const diff = round3(l.countedQty - l.expectedQty);
    return { ...l, diff, value: l.pricePerUnit === null ? null : Math.round(diff * l.pricePerUnit) };
  }).filter((l) => l.diff !== 0 || (l.diffPieces ?? 0) !== 0);
  if (lines.length === 0) return { discrepancyId: null };
  const shortage = sum(lines.map((l) => (l.value !== null && l.value < 0 ? -l.value : 0)));
  const surplus = sum(lines.map((l) => (l.value !== null && l.value > 0 ? l.value : 0)));
  const surplusOnly = !lines.some((l) => l.diff < 0 || (l.diffPieces ?? 0) < 0);
  const status = surplusOnly ? 'resolved' : 'open';
  // D10: только излишек — решать некому и нечего, расхождение сразу «излишек принят» и без тревоги.
  const decision = surplusOnly ? { resolution: SURPLUS_ACCEPTED, resolvedAt: ctx.now } : {};
  const [row] = await tx.insert(discrepancies).values({ source: 'inventory', inventoryId: args.inventoryId, locationId: args.locationId, status, ...decision,
    shortageValue: shortage, surplusValue: surplus, isBlind: ctx.actor.role !== 'admin', createdAt: ctx.now }).returning({ id: discrepancies.id });
  await tx.insert(discrepancyLines).values(lines.map((l) => ({ discrepancyId: row.id, productId: l.productId, orderedQty: null, expectedQty: l.expectedQty,
    receivedQty: l.countedQty, diffQty: l.diff, diffPieces: l.diffPieces, withinTolerance: false, pricePerUnit: l.pricePerUnit, value: l.value })));
  await recordEntityEvent(tx, ctx, { entity: 'discrepancy', entityId: row.id, kind: 'created', toStatus: status,
    data: { inventoryId: args.inventoryId, ...(surplusOnly ? { resolution: SURPLUS_ACCEPTED } : {}) } });
  return { discrepancyId: row.id };
}

/** Открытое расхождение инвентаризации — для кнопок тревоги. */
export async function findOpenInventoryDiscrepancy(tx: Tx, args: { inventoryId: Id }): Promise<Id | null> {
  const [d] = await tx.select({ id: discrepancies.id }).from(discrepancies)
    .where(and(eq(discrepancies.inventoryId, args.inventoryId), eq(discrepancies.status, 'open'))).limit(1);
  return d?.id ?? null;
}

/**
 * Отмена завершённой инвентаризации снимает её расхождение из любого статуса (D10): разницы на остатке больше нет, решение
 * («вина сотрудника», «принято»…) снимается, чтобы в отчётах и плюсах и минусах его не было. Прежнее решение остаётся в событии.
 */
export async function supersedeInventoryDifferences(tx: Tx, ctx: Ctx, args: { inventoryId: Id; reason: string }): Promise<Id | null> {
  // Строка под замком (порядок: документ уже взят вызывающим, затем расхождение): кнопка тревоги не впишет решение между чтением и снятием.
  const [d] = await tx.select().from(discrepancies)
    .where(and(eq(discrepancies.inventoryId, args.inventoryId), ne(discrepancies.status, 'superseded'))).limit(1).for('update');
  if (!d) return null;
  await tx.update(discrepancies).set({ status: 'superseded', resolution: null, employeeUserId: null, comment: null, resolvedBy: null, resolvedAt: null })
    .where(eq(discrepancies.id, d.id));
  await recordEntityEvent(tx, ctx, { entity: 'discrepancy', entityId: d.id, kind: 'superseded', fromStatus: d.status, toStatus: 'superseded',
    reason: args.reason, data: { inventoryId: args.inventoryId, cancelled: true,
      liftedDecision: d.resolution ? { resolution: d.resolution, employeeUserId: d.employeeUserId, comment: d.comment, resolvedBy: d.resolvedBy } : null } });
  return d.id;
}
