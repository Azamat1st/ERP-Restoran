// Отгрузка покупателю (решения 13, 15 части A2B; R19–R21): склад или Маркет отгружает по цене покупателя на день отгрузки,
// приёмку по факту вносит сотрудник точки-источника с фото подписанной накладной: непринятое возвращается в остаток,
// на сумму принятого открывается долг. Цена копируется в строку при отгрузке и больше не пересчитывается (ревью 07).
// Закрытый месяц своей проверкой здесь не держится: правка и отмена передают `closedEditId` в ledger, приёмка — `kind: 'acceptance'`.
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { customers, documents } from '@/db/schema';
import { getSettings, QTY_MAX, qtyError } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { cancelDocument, catchFailure, createDocument, lockDocument, postMovements, reviseDocument, transition, type DocumentLineView,
  type LineInput } from '@/domain/ledger';
import { afterDecrease, baseQty, docLines, loadProducts, overdraftRefusal, photosOwned, pointOfType, replayPosted } from '@/domain/movement';
import { err, localDateIn, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, DocStatus, Id, Money, Result } from '@/domain/platform/types';
import { customerPricesAt } from './prices';
import { acceptedOnOf, recordSaleDebt } from './debts';
import { SALE_LINES_MAX, SALE_REASON_MIN, SALE_SOURCE_TYPES, type AcceptSaleInput, type CancelSaleInput, type CorrectSaleInput, type CreateSaleInput,
  type SaleQtyLine } from './types';

const EPS = 0.0005;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const ACCEPTED: DocStatus[] = ['received', 'received_with_discrepancy'];
const uuid = z.uuid('errors.field.invalid');
const isoTime = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'errors.field.invalid');
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid');
const text = z.string().trim().max(500).nullish().transform((s) => s || null);
const qty = z.number().finite().nonnegative('errors.field.invalid').max(QTY_MAX, 'errors.field.invalid');
const reason = z.string().trim().min(SALE_REASON_MIN, 'sales.err.reasonShort').max(500);
const qtyLines = z.array(z.object({ productId: uuid, qty, unit: z.string().max(60).nullish(), pieces: z.number().int().nonnegative().nullish() }))
  .max(SALE_LINES_MAX);
const invalid = (fields: Record<string, string>): Result<never> => err('VALIDATION', 'errors.validation', { fields });

const createSchema = z.object({ idempotencyKey: uuid, customerId: uuid,
  lines: z.array(z.object({ productId: uuid, qty, unit: z.string().max(60).nullish(), pieces: z.number().int().nonnegative().nullish() }))
    .min(1, 'sales.err.noLines').max(SALE_LINES_MAX),
  carrierText: text, note: text, overdraftConfirmed: z.boolean(), clientCreatedAt: isoTime });
const acceptSchema = z.object({ idempotencyKey: uuid, documentId: uuid, expectedRevision: z.number().int().positive(), acceptedOn: localDate,
  lines: qtyLines, photoFileId: uuid.nullish(), clientCreatedAt: isoTime });
const correctSchema = z.object({ idempotencyKey: uuid, documentId: uuid, expectedRevision: z.number().int().positive(),
  lines: qtyLines.min(1, 'sales.err.noLines'), reason, closedEditId: uuid.nullish(), overdraftConfirmed: z.boolean().default(false) });
const cancelSchema = z.object({ documentId: uuid, reason, closedEditId: uuid.nullish() });

/** Сумма строк: цена за базовую единицу × количество, по строке до копейки. */
export const saleTotal = (lines: { qty: number | null; pricePerUnit?: Money | null }[]): Money =>
  lines.reduce((a, l) => a + Math.round((l.qty ?? 0) * (l.pricePerUnit ?? 0)), 0);

const duplicated = (ids: Id[]) => new Set(ids).size !== ids.length;

/** Отгрузка: «в пути», остаток источника уменьшен, цена каждой строки — утверждённая цена покупателя на сегодня. */
export async function createSale(ctx: Ctx, input: CreateSaleInput): Promise<Result<{ documentId: Id; number: number }>> {
  if (!ctx.actingLocationId || !can(ctx.actor, 'sale.create', { locationId: ctx.actingLocationId })) return err('FORBIDDEN');
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  const ids = s.lines.map((l) => l.productId);
  if (duplicated(ids)) return invalid({ lines: 'sales.err.duplicateProduct' });
  const { timezone } = await getSettings();
  return catchFailure(() => withTx(async (tx) => {
    const replayed = await replayPosted(tx, ctx, s.idempotencyKey);
    if (replayed) return replayed;
    const src = await pointOfType(tx, ctx.actingLocationId!, SALE_SOURCE_TYPES);
    if (!src) return err('FORBIDDEN');
    const [customer] = await tx.select({ id: customers.id, isActive: customers.isActive }).from(customers).where(eq(customers.id, s.customerId));
    if (!customer) return invalid({ customerId: 'errors.field.invalid' });
    if (!customer.isActive) return invalid({ customerId: 'sales.err.customerInactive' });
    const built = await docLines(tx, s.lines);
    if (!built.ok) return built;
    const { lines, prods } = built.data;
    const prices = await customerPricesAt(tx, { customerId: customer.id, productIds: ids, date: localDateIn(ctx.now, timezone) });
    const missing = lines.filter((l) => !prices.has(l.productId));
    if (missing.length > 0) {
      return err('VALIDATION', 'sales.err.noPrice', { meta: { products: missing.map((l) => ({ productId: l.productId, productName: prods.get(l.productId)!.name })) } });
    }
    const refused = await overdraftRefusal(tx, ctx, src, lines, prods, s.overdraftConfirmed);
    if (refused) return refused;
    const doc = await createDocument(tx, ctx, { type: 'sale', kind: null, status: 'in_transit', locationId: src.id, fromLocationId: src.id,
      customerId: customer.id, carrier: s.carrierText ? { text: s.carrierText } : null, reasonText: s.note,
      lines: lines.map((l) => ({ ...l, workerId: null, pricePerUnit: prices.get(l.productId)! })),
      idempotencyKey: s.idempotencyKey, clientCreatedAt: s.clientCreatedAt });
    if (doc.replayed) return { ok: true as const, data: { documentId: doc.id, number: doc.number }, replayed: true };
    await postMovements(tx, { documentId: doc.id });
    await afterDecrease(tx, ctx, src.id, ids);
    return ok({ documentId: doc.id, number: doc.number });
  }));
}

/** Повтор приёмки или исправления: ключ лежит в событии версии (`revised`, data.saleKey). Чужой автор или документ — CONFLICT. */
async function saleReplay(tx: Tx, ctx: Ctx, documentId: Id, key: string): Promise<Result<{ revision: number }> | null> {
  const res = await tx.execute(sql`SELECT document_id::text AS doc, actor_user_id::text AS actor, (data->>'revision')::int AS revision
    FROM document_events WHERE kind = 'revised' AND data->>'saleKey' = ${key} LIMIT 1`);
  const row = res.rows[0] as { doc: string; actor: string; revision: number } | undefined;
  if (!row) return null;
  if (row.actor !== ctx.actor.userId || row.doc !== documentId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  return { ok: true, data: { revision: Number(row.revision) }, replayed: true };
}

async function customerOf(tx: Tx, documentId: Id): Promise<Id> {
  const [row] = await tx.select({ customerId: documents.customerId }).from(documents).where(eq(documents.id, documentId));
  return row!.customerId!;
}

/** Строки приёмки и исправления в базовой единице: упаковку переводит сервер (`baseQty`, как у прочих операций точки); чужая — VALIDATION. */
async function inBaseUnit(tx: Tx, input: SaleQtyLine[]): Promise<Result<SaleQtyLine[]>> {
  const prods = await loadProducts(tx, input.map((l) => l.productId));
  const fields: Record<string, string> = {};
  const lines = input.map((l, i) => {
    const p = prods.get(l.productId);
    if (!p) return { productId: l.productId, qty: l.qty, pieces: l.pieces ?? null };
    const q = baseQty(p, l, true);
    if (!q.ok) fields[`lines.${i}.qty`] = q.key;
    return { productId: l.productId, qty: q.ok ? q.qty : l.qty, pieces: l.pieces ?? null };
  });
  return Object.keys(fields).length > 0 ? invalid(fields) : ok(lines);
}

/** Принятое по строкам отгрузки: товар только из отгрузки, не больше отгруженного; не названный товар — принято 0. Цена — из отгрузки. */
function takenLines(shipped: DocumentLineView[], input: SaleQtyLine[]): Result<{ lines: LineInput[]; full: boolean }> {
  if (duplicated(input.map((l) => l.productId))) return invalid({ lines: 'sales.err.duplicateProduct' });
  const fields: Record<string, string> = {};
  input.forEach((l, i) => {
    const s = shipped.find((x) => x.productId === l.productId);
    if (!s) fields[`lines.${i}.productId`] = 'sales.err.notShipped';
    else if (l.qty > (s.qty ?? 0) + EPS) fields[`lines.${i}.qty`] = 'sales.err.overShipped';
    else if (l.qty > 0 && qtyError(l.qty, s.unit)) fields[`lines.${i}.qty`] = qtyError(l.qty, s.unit)!;
  });
  if (Object.keys(fields).length > 0) return invalid(fields);
  let full = true;
  const lines = shipped.map((s) => {
    const got = input.find((x) => x.productId === s.productId);
    const taken = round3(got?.qty ?? 0);
    const whole = Math.abs(taken - (s.qty ?? 0)) < EPS;
    if (!whole) full = false;
    return { productId: s.productId, qty: taken, pieces: got?.pieces ?? (whole ? (s.pieces ?? null) : null), pricePerUnit: s.pricePerUnit ?? null };
  });
  return ok({ lines, full });
}

/** Приёмка покупателем по факту: новая версия с принятым, фото накладной, статус, долг на сумму принятого со сроком покупателя. */
export async function acceptSale(ctx: Ctx, input: AcceptSaleInput): Promise<Result<{ revision: number }>> {
  const parsed = acceptSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!a.photoFileId) return invalid({ photoFileId: 'sales.err.photoRequired' });
  const photoId = a.photoFileId;
  const { timezone } = await getSettings();
  return catchFailure(() => withTx(async (tx) => {
    const doc = await lockDocument(tx, a.documentId);
    if (doc.type !== 'sale') return err('NOT_FOUND');
    const replayed = await saleReplay(tx, ctx, doc.id, a.idempotencyKey);
    if (replayed) return replayed;
    if (!can(ctx.actor, 'sale.accept', { locationId: doc.location.id })) return err('FORBIDDEN');
    if (doc.status !== 'in_transit') return err('CONFLICT', 'ledger.statusChanged', { meta: { status: doc.status } });
    if (doc.revision !== a.expectedRevision) return err('CONFLICT', 'sales.err.staleRevision', { meta: { revision: doc.revision } });
    if (a.acceptedOn < localDateIn(new Date(doc.createdAt), timezone) || a.acceptedOn > localDateIn(ctx.now, timezone)) {
      return invalid({ acceptedOn: 'sales.err.acceptedOn' });
    }
    const base = await inBaseUnit(tx, a.lines);
    if (!base.ok) return base;
    const taken = takenLines(doc.lines, base.data);
    if (!taken.ok) return taken;
    if (!(await photosOwned(tx, ctx, [photoId]))) return invalid({ photoFileId: 'sales.err.photoNotYours' });
    const { revision } = await reviseDocument(tx, ctx, { documentId: doc.id, lines: taken.data.lines, reason: null, kind: 'acceptance',
      patch: { photos: [...doc.photos, { fileId: photoId, role: 'invoice' }] }, eventData: { acceptedOn: a.acceptedOn, saleKey: a.idempotencyKey } });
    await transition(tx, ctx, { documentId: doc.id, from: ['in_transit'], to: taken.data.full ? 'received' : 'received_with_discrepancy',
      event: 'received', data: { acceptedOn: a.acceptedOn } });
    await recordSaleDebt(tx, ctx, { documentId: doc.id, revision, customerId: await customerOf(tx, doc.id),
      amountDelta: saleTotal(taken.data.lines), businessDate: a.acceptedOn, acceptedOn: a.acceptedOn });
    return ok({ revision });
  }));
}

/** Сколько исправление добавляет к принятому по товару: это новое уменьшение остатка источника (ревью 08 №1). */
function increasesOf(before: { productId: Id; qty: number | null }[], after: LineInput[]): { productId: Id; qty: number }[] {
  return after.map((l) => ({ productId: l.productId, qty: round3(l.qty - (before.find((b) => b.productId === l.productId)?.qty ?? 0)) }))
    .filter((l) => l.qty > EPS);
}

/** Исправление после приёмки (учредитель, гл. бухгалтер): новая версия по тем же ценам, поправка долга на разницу.
 *  Больше принятого — меньше остатка источника: то же предупреждение о перерасходе, что у отгрузки, и задача минимума. */
export async function correctSale(ctx: Ctx, input: CorrectSaleInput): Promise<Result<{ revision: number }>> {
  if (!can(ctx.actor, 'sale.correct')) return err('FORBIDDEN');
  const parsed = correctSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const c = parsed.data;
  const { timezone } = await getSettings();
  return catchFailure(() => withTx(async (tx) => {
    const doc = await lockDocument(tx, c.documentId);
    if (doc.type !== 'sale') return err('NOT_FOUND');
    const replayed = await saleReplay(tx, ctx, doc.id, c.idempotencyKey);
    if (replayed) return replayed;
    if (!ACCEPTED.includes(doc.status)) return err('CONFLICT', 'ledger.statusChanged', { meta: { status: doc.status } });
    if (doc.revision !== c.expectedRevision) return err('CONFLICT', 'sales.err.staleRevision', { meta: { revision: doc.revision } });
    const shipped = doc.revisions.find((r) => r.revision === 1)?.lines ?? [];
    const base = await inBaseUnit(tx, c.lines);
    if (!base.ok) return base;
    const taken = takenLines(shipped, base.data);
    if (!taken.ok) return taken;
    const increases = increasesOf(doc.lines, taken.data.lines);
    const src = increases.length > 0 ? await pointOfType(tx, doc.location.id, SALE_SOURCE_TYPES) : null;
    if (src) {
      const built = await docLines(tx, increases);
      if (!built.ok) return built;
      const refused = await overdraftRefusal(tx, ctx, src, built.data.lines, built.data.prods, c.overdraftConfirmed);
      if (refused) return refused;
    }
    const { revision } = await reviseDocument(tx, ctx, { documentId: doc.id, lines: taken.data.lines, reason: c.reason, kind: 'edit',
      closedEditId: c.closedEditId, eventData: { saleKey: c.idempotencyKey } });
    const status: DocStatus = taken.data.full ? 'received' : 'received_with_discrepancy';
    if (status !== doc.status) await transition(tx, ctx, { documentId: doc.id, from: [doc.status], to: status, event: 'status_recount' });
    await recordSaleDebt(tx, ctx, { documentId: doc.id, revision, customerId: await customerOf(tx, doc.id),
      amountDelta: saleTotal(taken.data.lines) - saleTotal(doc.lines), businessDate: localDateIn(ctx.now, timezone),
      acceptedOn: (await acceptedOnOf(tx, doc.id)) ?? localDateIn(ctx.now, timezone) });
    if (increases.length > 0) await afterDecrease(tx, ctx, doc.location.id, increases.map((l) => l.productId));
    return ok({ revision });
  }));
}

/** Отмена: до приёмки — сотрудник точки-источника или учредитель, после — только учредитель; товар возвращается, долг минус сумма. */
export async function cancelSale(ctx: Ctx, input: CancelSaleInput): Promise<Result<void>> {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const c = parsed.data;
  const { timezone } = await getSettings();
  return catchFailure(() => withTx(async (tx) => {
    const doc = await lockDocument(tx, c.documentId);
    if (doc.type !== 'sale') return err('NOT_FOUND');
    if (doc.status === 'cancelled') return err('CONFLICT', 'ledger.statusChanged', { meta: { status: doc.status } });
    const accepted = ACCEPTED.includes(doc.status);
    if (accepted && ctx.actor.role !== 'admin') return err('FORBIDDEN', 'sales.err.adminCancels');
    if (!accepted && !can(ctx.actor, 'sale.create', { locationId: doc.location.id })) return err('FORBIDDEN');
    await cancelDocument(tx, ctx, { documentId: doc.id, reason: c.reason, closedEditId: c.closedEditId });
    if (accepted) {
      await recordSaleDebt(tx, ctx, { documentId: doc.id, revision: doc.revision, customerId: await customerOf(tx, doc.id),
        amountDelta: -saleTotal(doc.lines), businessDate: localDateIn(ctx.now, timezone), acceptedOn: (await acceptedOnOf(tx, doc.id)) ?? localDateIn(ctx.now, timezone),
        dedupeKey: `sale:${doc.id}:cancelled` });
    }
    return ok(undefined);
  }));
}
