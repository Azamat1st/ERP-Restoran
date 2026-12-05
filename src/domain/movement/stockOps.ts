// Общее для выдачи, выпуска, списания и возврата поставщику (таск 10, §10): точка команды, строки, перерасход, повтор ключа, минимум.
import { sql } from 'drizzle-orm';
import type { Location } from '@/domain/catalog/types';
import { photoTimeFlag } from '@/domain/files';
import { can } from '@/domain/identity/permissions';
import type { Permission } from '@/domain/identity/types';
import { getBalancesTx, setPhotoFlag, type LineInput } from '@/domain/ledger';
import { err, ok, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocationType, Result } from '@/domain/platform/types';
import { ensureMinStockTask } from '@/domain/purchasing/minStock';
import { baseQty, EPS, invalid, loadLocations, loadProducts, round3 } from './common';
import { isBookHidden } from './pointStock';
import type { OverdraftLine, PostedResult, QtyLine } from './types';

export const STOCK_POINTS: readonly LocationType[] = ['warehouse', 'cex'];
export const ANY_POINT: readonly LocationType[] = ['warehouse', 'cex', 'restaurant', 'market'];
type Prods = Awaited<ReturnType<typeof loadProducts>>;

/** Точка команды с правом до разбора входа (§4): нет выбранной точки или она чужая — null → FORBIDDEN. */
export function pointOf(ctx: Ctx, perm: Permission): Id | null {
  const at = ctx.actingLocationId;
  return at && can(ctx.actor, perm, { locationId: at }) ? at : null;
}

/** Точка в транзакции: активна и нужного типа. Админ проходит `can` на любой точке, поэтому тип проверяется здесь. */
export async function pointOfType(tx: Tx, id: Id, types: readonly LocationType[]): Promise<Location | null> {
  const loc = (await loadLocations(tx, [id])).get(id);
  return loc?.isActive && types.includes(loc.type) ? loc : null;
}

/** Тот же ключ того же автора — прежний документ с replayed; чужой ключ — CONFLICT (§7). Проверяется до PIN. */
export async function replayPosted(tx: Tx, ctx: Ctx, key: string): Promise<Result<PostedResult> | null> {
  const found = await tx.execute(sql`SELECT id::text AS id, number, author_user_id::text AS author FROM documents WHERE idempotency_key = ${key}`);
  const row = found.rows[0] as { id: string; number: number; author: string } | undefined;
  if (!row) return null;
  if (row.author !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  return { ok: true, data: { documentId: row.id, number: Number(row.number) }, replayed: true };
}

/** Строки документа в базовой единице; ошибки — по полю строки. */
export async function docLines(tx: Tx, input: (QtyLine & { workerId?: Id | null })[]): Promise<Result<{ lines: LineInput[]; prods: Prods }>> {
  const prods = await loadProducts(tx, input.map((l) => l.productId));
  const fields: Record<string, string> = {};
  const lines: LineInput[] = [];
  input.forEach((l, i) => {
    const p = prods.get(l.productId);
    if (!p) { fields[`lines.${i}.productId`] = 'errors.field.invalid'; return; }
    const q = baseQty(p, l);
    if (!q.ok) { fields[`lines.${i}.qty`] = q.key; return; }
    lines.push({ productId: p.id, qty: q.qty, enteredQty: l.qty, enteredUnit: l.unit ?? null, pieces: l.pieces ?? null,
      pieceWeights: l.pieceWeights ?? null, workerId: l.workerId ?? null });
  });
  return Object.keys(fields).length > 0 ? invalid(fields) : ok({ lines, prods });
}

/**
 * Перерасход у точки с остатком без подтверждения → VALIDATION `movement.ship.overdraft` (история 66) — у отгрузки, выдачи, списания и возврата.
 * Пока на точке идёт подсчёт (D10, кроме админа), ответ — `movement.ship.overdraftHidden` и строки без единого числа: учёт не раскрывается.
 */
export async function overdraftRefusal(tx: Tx, ctx: Ctx, loc: Location, lines: LineInput[], prods: Prods, confirmed: boolean): Promise<Result<never> | null> {
  if (!loc.tracksStock || confirmed) return null;
  const book = await getBalancesTx(tx, { locationId: loc.id, productIds: lines.map((l) => l.productId) });
  const taking = new Map<Id, number>();
  for (const l of lines) taking.set(l.productId, round3((taking.get(l.productId) ?? 0) + l.qty));
  const overIds = [...taking.keys()].filter((id) => taking.get(id)! > (book.get(id)?.qty ?? 0) + EPS);
  if (overIds.length === 0) return null;
  const product = (id: Id) => ({ productId: id, productName: prods.get(id)!.name, unit: prods.get(id)!.baseUnit });
  if (await isBookHidden(tx, ctx, loc.id)) {
    const hidden: OverdraftLine[] = overIds.map((id) => ({ ...product(id), book: null, shipping: null }));
    return err('VALIDATION', 'movement.ship.overdraftHidden', { meta: { overdraft: hidden } });
  }
  const over: OverdraftLine[] = overIds.map((id) => ({ ...product(id), book: book.get(id)?.qty ?? 0, shipping: taking.get(id)! }));
  return err('VALIDATION', 'movement.ship.overdraft', { meta: { overdraft: over } });
}

/** После записи, уменьшившей остаток склада или цеха, — задача «минимальный остаток» (история 76; тип точки проверяет purchasing). */
export async function afterDecrease(tx: Tx, ctx: Ctx, locationId: Id, productIds: Id[]): Promise<void> {
  for (const productId of new Set(productIds)) await ensureMinStockTask(tx, ctx, { productId, locationId });
}

/** Метка «фото не с камеры?» по времени операции на телефоне (§14). */
export async function flagPhotos(tx: Tx, documentId: Id, photoIds: Id[], clientCreatedAt: string): Promise<void> {
  if (photoIds.length === 0) return;
  await setPhotoFlag(tx, { documentId, flag: await photoTimeFlag(tx, { fileIds: photoIds, operationAt: new Date(clientCreatedAt) }) });
}
