// Импорт товаров из Excel (§6, история 10): предпросмотр хранится в базе час; «Записать» — одна транзакция или ничего.
import { and, eq, inArray, lt } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { importPreviews, locations, products } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { BaseUnit, Ctx, Id, Result } from '@/domain/platform/types';
import { forbidden, uuid } from './common';
import { readImportFile } from './importFile';
import { recordChange } from './internal';
import { displayName, normName } from './normalize';
import { MAX_PACK_UNITS, PRODUCT_NAME_MAX, SOURCE_LOCATION_TYPES, type PackUnit, type ProductInput } from './types';
import { parseQty } from './units';

const PREVIEW_TTL_MS = 60 * 60 * 1000;
const GROUP_MAX = 60;
const CHUNK = 1000;
const UNITS: Record<string, BaseUnit> = { kg: 'kg', 'кг': 'kg', l: 'l', 'л': 'l', pcs: 'pcs', 'шт': 'pcs', dona: 'pcs' };
const YES = new Set(['да', 'ha', 'yes', '1', '+', 'true']);
const NO = new Set(['', 'нет', "yo'q", 'yoʻq', 'yoq', 'no', '0', '-', 'false']);

export type ImportError = { row: number; column: string; messageKey: string };
type Item = { row: number; norm: string; name: string; group: string | null; baseUnit: BaseUnit; pack: PackUnit | null;
  isMeat: boolean; hasPieces: boolean; supplyLocationId: Id | null };
type Snapshot = Omit<ProductInput, 'name'> & { name: string };
type Plan = { create: Item[]; update: { id: Id; before: Snapshot; after: Snapshot }[]; errors: ImportError[] };
type Summary = { toCreate: number; toUpdate: number; errors: ImportError[]; committed?: { created: number; updated: number } };
type Sources = Map<string, { id: Id; ok: boolean }>;

function yesNo(text: string): boolean | null {
  const v = text.toLowerCase();
  return YES.has(v) ? true : NO.has(v) ? false : null;
}

/** Одна строка файла → товар или ошибки по колонкам. */
function parseRow(cells: string[], row: number, sources: Sources): { item: Item | null; errors: ImportError[] } {
  const [rawName, rawGroup, rawUnit, packName, packFactor, rawMeat, rawPieces, rawSupply] = cells;
  const errors: ImportError[] = [];
  const fail = (column: string, key: string) => errors.push({ row, column, messageKey: `import.error.${key}` });
  const name = displayName(rawName);
  if (!name) fail('name', 'nameRequired'); else if (name.length > PRODUCT_NAME_MAX) fail('name', 'nameTooLong');
  const group = displayName(rawGroup) || null;
  if (group && group.length > GROUP_MAX) fail('group', 'groupTooLong');
  const baseUnit = UNITS[rawUnit.toLowerCase().replace(/\.$/, '')];
  if (!baseUnit) fail('unit', 'unknownUnit');
  let pack: PackUnit | null = null;
  if (packName || packFactor) {
    const factor = parseQty(packFactor, baseUnit ?? 'kg');
    if (!packName) fail('packName', 'packName');
    else if (!factor.ok || factor.value <= 0) fail('packFactor', 'packFactor');
    else pack = { name: displayName(packName), factor: factor.value };
  }
  const isMeat = yesNo(rawMeat);
  if (isMeat === null) fail('isMeat', 'yesNo');
  const hasPieces = yesNo(rawPieces);
  if (hasPieces === null) fail('hasPieces', 'yesNo');
  else if (hasPieces && baseUnit && baseUnit !== 'kg') fail('hasPieces', 'piecesOnlyKg');
  const supply = rawSupply ? sources.get(normName(rawSupply)) : null;
  if (rawSupply && !supply?.ok) fail('supply', 'supply');
  if (errors.length > 0 || !baseUnit) return { item: null, errors };
  return { item: { row, norm: normName(name), name, group, baseUnit, pack, isMeat: Boolean(isMeat), hasPieces: Boolean(hasPieces),
    supplyLocationId: supply?.id ?? null }, errors };
}

const snapshot = (p: typeof products.$inferSelect): Snapshot => ({ name: p.name, group: p.groupName, baseUnit: p.baseUnit, packUnits: p.packUnits,
  isMeat: p.isMeat, hasPieces: p.hasPieces, supplyLocationId: p.supplyLocationId });

/** Упаковка из файла: одноимённая меняется на месте, новая встаёт в конец; стало бы больше MAX_PACK_UNITS — null (ошибка строки). */
function mergePacks(current: PackUnit[], pack: PackUnit | null): PackUnit[] | null {
  if (!pack) return current;
  const at = current.findIndex((u) => normName(u.name) === normName(pack.name));
  if (at >= 0) return current.map((u, i) => (i === at ? pack : u));
  return current.length < MAX_PACK_UNITS ? [...current, pack] : null;
}

/** Есть по нормализованному названию — обновить (если что-то меняется), нет — создать. */
async function plan(db: Tx | ReturnType<typeof getDb>, items: Item[]): Promise<Plan> {
  const norms = items.map((i) => i.norm);
  const existing = norms.length > 0 ? await db.select().from(products).where(inArray(products.nameNorm, norms)) : [];
  const byNorm = new Map(existing.map((p) => [p.nameNorm, p]));
  const result: Plan = { create: [], update: [], errors: [] };
  for (const item of items) {
    const found = byNorm.get(item.norm);
    if (!found) { result.create.push(item); continue; }
    const before = snapshot(found);
    const packUnits = mergePacks(before.packUnits, item.pack);
    if (!packUnits) {
      result.errors.push({ row: item.row, column: 'packName', messageKey: 'import.error.tooManyPacks' });
      continue;
    }
    const after: Snapshot = { ...before, group: item.group, baseUnit: item.baseUnit, packUnits,
      isMeat: item.isMeat, hasPieces: item.hasPieces, supplyLocationId: item.supplyLocationId };
    if (JSON.stringify(after) !== JSON.stringify(before) || found.needsReview) result.update.push({ id: found.id, before, after });
  }
  return result;
}

const previewSchema = z.object({ fileName: z.string().min(1).max(200), bytes: z.instanceof(Uint8Array) });

export async function importProductsPreview(ctx: Ctx, input: { fileName: string; bytes: Uint8Array }):
  Promise<Result<{ previewId: Id; toCreate: number; toUpdate: number; errors: ImportError[] }>> {
  if (!can(ctx.actor, 'catalog.manage')) return forbidden();
  const parsed = previewSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const cells = await readImportFile(parsed.data.fileName, parsed.data.bytes);
  if (!cells.ok) return cells;
  const db = getDb();
  const sources: Sources = new Map((await db.select().from(locations)).map((l) =>
    [normName(l.name), { id: l.id, ok: l.isActive && SOURCE_LOCATION_TYPES.includes(l.type) }]));
  const items: Item[] = [];
  const errors: ImportError[] = [];
  const seen = new Set<string>();
  cells.data.forEach((row, i) => {
    if (row.every((c) => c === '')) return;
    const rowNo = i + 2;
    const parsedRow = parseRow(row, rowNo, sources);
    const norm = normName(row[0]);
    if (norm && seen.has(norm)) parsedRow.errors.unshift({ row: rowNo, column: 'name', messageKey: 'import.error.duplicate' });
    if (norm) seen.add(norm);
    if (parsedRow.errors.length > 0) errors.push(...parsedRow.errors);
    else if (parsedRow.item) items.push(parsedRow.item);
  });
  const { create, update, errors: planErrors } = await plan(db, items);
  errors.push(...planErrors);
  errors.sort((a, b) => a.row - b.row);
  const summary: Summary = { toCreate: create.length, toUpdate: update.length, errors };
  await db.delete(importPreviews).where(lt(importPreviews.createdAt, new Date(ctx.now.getTime() - PREVIEW_TTL_MS)));
  const [row] = await db.insert(importPreviews).values({ createdBy: ctx.actor.userId, createdAt: ctx.now, rows: items, summary }).returning();
  return ok({ previewId: row.id, toCreate: summary.toCreate, toUpdate: summary.toUpdate, errors });
}

async function writePlan(tx: Tx, ctx: Ctx, { create, update }: Plan): Promise<void> {
  for (let i = 0; i < create.length; i += CHUNK) {
    const created = await tx.insert(products).values(create.slice(i, i + CHUNK).map((it) => ({ name: it.name, nameNorm: it.norm,
      groupName: it.group, baseUnit: it.baseUnit, packUnits: it.pack ? [it.pack] : [], isMeat: it.isMeat, hasPieces: it.hasPieces,
      supplyLocationId: it.supplyLocationId, createdAt: ctx.now, createdBy: ctx.actor.userId }))).returning();
    for (const p of created) {
      await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'product', entityId: p.id, action: 'import_create',
        before: null, after: { ...snapshot(p), needsReview: false } });
    }
  }
  for (const u of update) {
    await tx.update(products).set({ groupName: u.after.group, baseUnit: u.after.baseUnit, packUnits: u.after.packUnits, isMeat: u.after.isMeat,
      hasPieces: u.after.hasPieces, supplyLocationId: u.after.supplyLocationId, needsReview: false }).where(eq(products.id, u.id));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'product', entityId: u.id, action: 'import_update',
      before: u.before, after: { ...u.after, needsReview: false } });
  }
}

/** «Записать»: при ошибках предпросмотра — CONFLICT и ничего; повторное нажатие отдаёт тот же итог. */
export async function importProductsCommit(ctx: Ctx, input: { previewId: Id }): Promise<Result<{ created: number; updated: number }>> {
  if (!can(ctx.actor, 'catalog.manage')) return forbidden();
  const parsed = z.object({ previewId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const [preview] = await tx.select().from(importPreviews)
      .where(and(eq(importPreviews.id, parsed.data.previewId), eq(importPreviews.createdBy, ctx.actor.userId))).for('update');
    if (!preview || ctx.now.getTime() - preview.createdAt.getTime() > PREVIEW_TTL_MS) return err('NOT_FOUND', 'import.error.expired');
    const summary = preview.summary as Summary;
    if (summary.committed) return { ok: true as const, data: summary.committed, replayed: true };
    if (summary.errors.length > 0) return err('CONFLICT', 'import.error.hasErrors');
    const todo = await plan(tx, preview.rows as Item[]);
    if (todo.errors.length > 0) return err('CONFLICT', 'import.error.hasErrors'); // товар изменился после предпросмотра
    await writePlan(tx, ctx, todo);
    const committed = { created: todo.create.length, updated: todo.update.length };
    await tx.update(importPreviews).set({ summary: { ...summary, committed } }).where(eq(importPreviews.id, preview.id));
    return ok(committed);
  });
}
