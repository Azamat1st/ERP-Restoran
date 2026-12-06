// Вид документа: полный, слепой (принимающей стороне непринятого входящего) и без денег (§4, §7, §9).
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { documentEvents, documentLines, documentPhotos, documents, locations, products, suppliers, users, workers } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import { recountWindowFor } from '@/domain/receiving/window';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, DocStatus, Id, Result } from '@/domain/platform/types';
import { canSee, fromLocationOf, isBlindFor, seesMoney, toLocationOf } from './access';
import { headerOf, lockRow, MOVEMENTS_EVENT } from './documents';
import type { DocumentLineView, DocumentView, HeaderSnapshot, PartyRef, PhotoFlag } from './types';

/** Задержка отправки (clientSentAt − client_created_at) больше этой — «записано без сети» (§3, D03). */
export const OFFLINE_DELAY_MINUTES = 5;
const MS_PER_MINUTE = 60_000;
export type ViewMode = { blind: boolean; money: boolean };
type DocRow = typeof documents.$inferSelect;
export { canSee, isBlindFor, seesMoney } from './access';

const iso = (d: Date) => d.toISOString();

async function namesOf(tx: Tx, doc: DocRow) {
  const locIds = [doc.locationId, doc.fromLocationId, doc.toLocationId].filter((v): v is Id => Boolean(v));
  const [locs, supplier, author, worker, carrier] = await Promise.all([
    tx.select({ id: locations.id, name: locations.name }).from(locations).where(inArray(locations.id, locIds)),
    doc.supplierId ? tx.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(eq(suppliers.id, doc.supplierId)) : [],
    tx.select({ name: users.fullName }).from(users).where(eq(users.id, doc.authorUserId)),
    doc.workerId ? tx.select({ id: workers.id, name: workers.fullName }).from(workers).where(eq(workers.id, doc.workerId)) : [],
    doc.carrierWorkerId ? tx.select({ name: workers.fullName }).from(workers).where(eq(workers.id, doc.carrierWorkerId)) : [],
  ]);
  const loc = new Map(locs.map((l) => [l.id, l.name]));
  return { loc, supplier: supplier[0] ?? null, authorName: author[0]?.name ?? '', worker: worker[0] ?? null, carrierName: carrier[0]?.name ?? null };
}

function parties(doc: DocRow, names: Awaited<ReturnType<typeof namesOf>>): { from: PartyRef | null; to: PartyRef | null } {
  const place = (id: Id): PartyRef => ({ kind: 'location', id, name: names.loc.get(id) ?? '' });
  const supplier: PartyRef | null = names.supplier ? { kind: 'supplier', ...names.supplier } : null;
  const fromId = fromLocationOf(doc);
  const toId = toLocationOf(doc);
  return {
    from: fromId ? place(fromId) : doc.type === 'purchase' || doc.type === 'receipt' ? supplier : null,
    to: toId ? place(toId) : doc.type === 'supplier_return' ? supplier : null,
  };
}

function lineView(row: typeof documentLines.$inferSelect & { productName: string; unit: DocumentLineView['unit'] }, mode: ViewMode): DocumentLineView {
  const hidden = mode.blind;
  return {
    id: row.id, productId: row.productId, productName: row.productName, unit: row.unit,
    qty: hidden ? null : row.qty, pieces: hidden ? null : row.pieces, pieceWeights: hidden ? null : row.pieceWeights,
    enteredQty: hidden ? null : row.enteredQty, enteredUnit: hidden ? null : row.enteredUnit,
    pricePerUnit: hidden || !mode.money ? null : row.pricePerUnit, orderedQty: hidden ? null : row.orderedQty,
    taskIds: row.taskIds, requestLineId: row.requestLineId, workerId: row.workerId, overTaskReason: row.overTaskReason,
    priceConfirmed: row.priceConfirmed, notReceived: row.notReceived, note: row.note, direction: row.direction === 1 || row.direction === -1 ? row.direction : null,
  };
}

const hideMoney = (h: HeaderSnapshot, money: boolean): HeaderSnapshot => (money ? h : { ...h, receiptTotal: null });

type PhoneTime = Pick<DocumentView, 'clientSentAt' | 'clockSkewMinutes' | 'offline' | 'recordedOfflineAt'>;

/** §3 (D03): сдвиг = clientSentAt − created_at; задержка = clientSentAt − client_created_at (сдвиг сокращается). Без clientCreatedAt меток нет. */
function phoneTime(doc: Pick<DocRow, 'createdAt' | 'clientCreatedAt'>, sentIso: string | null): PhoneTime {
  if (!doc.clientCreatedAt) return { clientSentAt: sentIso, clockSkewMinutes: null, offline: false, recordedOfflineAt: null };
  const sent = sentIso ? new Date(sentIso) : doc.clientCreatedAt;
  const delayMs = sent.getTime() - doc.clientCreatedAt.getTime();
  const offline = delayMs > OFFLINE_DELAY_MINUTES * MS_PER_MINUTE;
  return {
    clientSentAt: iso(sent),
    clockSkewMinutes: Math.round((sent.getTime() - doc.createdAt.getTime()) / MS_PER_MINUTE),
    offline,
    recordedOfflineAt: offline ? iso(new Date(doc.createdAt.getTime() - delayMs)) : null,
  };
}

/** Имена поставщиков и точек по id (для изменений шапки в «Истории»). */
async function namesById(tx: Tx, maybeIds: (Id | null | undefined)[]): Promise<Record<Id, string>> {
  const ids = [...new Set(maybeIds.filter((v): v is Id => Boolean(v)))];
  if (ids.length === 0) return {};
  const [locs, sups] = await Promise.all([
    tx.select({ id: locations.id, name: locations.name }).from(locations).where(inArray(locations.id, ids)),
    tx.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(inArray(suppliers.id, ids)),
  ]);
  return Object.fromEntries([...locs, ...sups].map((r) => [r.id, r.name]));
}

/** Собирает вид документа в транзакции (или без неё — через getDb в вызывающем). */
export async function buildView(tx: Tx, doc: DocRow, mode: ViewMode): Promise<DocumentView> {
  const [names, lineRows, photos, events, settings] = await Promise.all([
    namesOf(tx, doc),
    tx.select({ line: documentLines, productName: products.name, unit: products.baseUnit }).from(documentLines)
      .innerJoin(products, eq(products.id, documentLines.productId))
      .where(eq(documentLines.documentId, doc.id)).orderBy(asc(documentLines.revision), asc(documentLines.lineNo)),
    tx.select({ fileId: documentPhotos.fileId, role: documentPhotos.role }).from(documentPhotos)
      .where(and(eq(documentPhotos.documentId, doc.id), eq(documentPhotos.revision, doc.currentRevision))),
    tx.select({ ev: documentEvents, actorName: users.fullName, workerName: workers.fullName }).from(documentEvents)
      .leftJoin(users, eq(users.id, documentEvents.actorUserId)).leftJoin(workers, eq(workers.id, documentEvents.workerId))
      .where(eq(documentEvents.documentId, doc.id)).orderBy(asc(documentEvents.id)),
    getSettings(),
  ]);
  const lines = lineRows.map((r) => ({ revision: r.line.revision, view: lineView({ ...r.line, productName: r.productName, unit: r.unit }, mode) }));
  const revisedEvents = events.filter((e) => e.ev.kind === 'revised');
  const revisions = mode.blind ? [] : Array.from({ length: doc.currentRevision }, (_, i) => {
    const revision = i + 1;
    const made = revisedEvents.find((e) => (e.ev.data as { revision?: number } | null)?.revision === revision);
    const next = revisedEvents.find((e) => (e.ev.data as { revision?: number } | null)?.revision === revision + 1);
    const header = next ? (next.ev.data as { before: HeaderSnapshot }).before : headerOf(doc);
    return { revision, at: iso(made?.ev.at ?? doc.createdAt), by: made?.actorName ?? names.authorName, reason: made?.ev.reason ?? null,
      lines: lines.filter((l) => l.revision === revision).map((l) => l.view), header: hideMoney(header, mode.money) };
  });
  const created = events.find((e) => e.ev.kind === 'created');
  const time = phoneTime(doc, (created?.ev.data as { clientSentAt?: string | null } | null)?.clientSentAt ?? null);
  const refNames = await namesById(tx, revisions.flatMap((r) => [r.header?.supplierId, r.header?.toLocationId]));
  const { from, to } = parties(doc, names);
  const carrier: DocumentView['carrier'] = names.carrierName ? { workerName: names.carrierName, confirmedAt: iso(doc.createdAt) }
    : doc.carrierText ? { text: doc.carrierText } : doc.carrierUnsignedReason ? { unsignedReason: doc.carrierUnsignedReason } : null;
  const photoFlag = doc.photoFlag as PhotoFlag | null;
  return {
    id: doc.id, type: doc.type, kind: doc.kind ?? null, number: doc.number, status: doc.status, revision: doc.currentRevision,
    location: { id: doc.locationId, name: names.loc.get(doc.locationId) ?? '' }, from, to,
    author: { userId: doc.authorUserId, name: names.authorName }, worker: names.worker, carrier,
    performedByAdmin: doc.performedByAdmin, isBlind: doc.isBlind,
    invoiceNumber: doc.invoiceNumber, receiptTotal: mode.blind || !mode.money ? null : doc.receiptTotal, noReceipt: doc.noReceipt,
    reasonCode: doc.reasonCode, reasonText: doc.reasonText,
    createdAt: iso(doc.createdAt), clientCreatedAt: doc.clientCreatedAt ? iso(doc.clientCreatedAt) : null, ...time,
    // D04: слепому виду — ни списка фото (чек, накладная, весы показывают те же количества и цены).
    photoFlag, photos: mode.blind ? [] : photos,
    lines: lines.filter((l) => l.revision === doc.currentRevision).map((l) => l.view),
    revisions,
    events: events.filter((e) => e.ev.kind !== MOVEMENTS_EVENT).map((e) => ({ at: iso(e.ev.at), kind: e.ev.kind, actorName: e.actorName,
      workerName: e.workerName, fromStatus: (e.ev.fromStatus as DocStatus | null) ?? null, toStatus: (e.ev.toStatus as DocStatus | null) ?? null,
      reason: e.ev.reason })),
    refNames,
    blind: mode.blind,
    marks: {
      clockSkew: time.clockSkewMinutes !== null && Math.abs(time.clockSkewMinutes) > settings.thresholds.clockSkewFlagMinutes,
      offline: time.offline,
      photoNotFromCamera: photoFlag === 'far' || photoFlag === 'unknown',
      performedByAdmin: doc.performedByAdmin,
      notBlind: doc.type === 'receipt' && doc.isBlind === false,
      cancelled: doc.status === 'cancelled',
      revised: doc.currentRevision > (doc.type === 'inventory' ? 2 : 1),   // ревизию 2 инвентаризации пишет завершение (как REVISED_SQL)
    },
  };
}

/** SELECT … FOR UPDATE и полный вид (внутренняя). */
export async function lockDocument(tx: Tx, documentId: Id): Promise<DocumentView> {
  const doc = await lockRow(tx, documentId);
  return buildView(tx, doc, { blind: false, money: true });
}

/** Команда: админу — полностью; автору и людям точек документа — полностью, принимающей стороне непринятого (и в окне пересчёта, D06) — слепой вид; чужим — FORBIDDEN. */
export async function getDocument(ctx: Ctx, input: { id: Id }): Promise<Result<DocumentView>> {
  const parsed = z.object({ id: z.uuid('errors.field.invalid') }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return withTx(async (tx) => {
    const [doc] = await tx.select().from(documents).where(eq(documents.id, parsed.data.id));
    if (!doc) return err('NOT_FOUND');
    if (!canSee(ctx.actor, doc)) return err('FORBIDDEN');
    const blind = isBlindFor(ctx.actor, doc, await recountWindowFor(tx, doc, ctx.now));
    return ok(await buildView(tx, doc, { blind, money: seesMoney(ctx.actor) }));
  });
}
