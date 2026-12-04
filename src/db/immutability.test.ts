import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import {
  alertEvents, alerts, authAttempts, changeLog, discrepancies, discrepancyLines, documentEvents, documentLines,
  documentPhotos, documents, receiptInvoiceLines, receiptInvoices, stockMovements,
} from '@/db/schema';
import { fakePhoto, makeWorld, resetDb, type World } from '@/testkit';

// История 80, §7 «Неизменяемость»: таблицы ⊘ — только вставка; у documents меняются 4 колонки, DELETE запрещён.
const APPEND_ONLY: [table: string, column: string][] = [
  ['auth_attempts', 'subject'],
  ['change_log', 'action'],
  ['document_lines', 'qty'],
  ['document_photos', 'role'],
  ['document_events', 'reason'],
  ['stock_movements', 'qty_delta'],
  ['receipt_invoices', 'invoice_number'],
  ['receipt_invoice_lines', 'invoice_qty'],
  ['discrepancy_lines', 'diff_qty'],
  ['alert_events', 'text'],
];

/** «SQLSTATE: сообщение», если база отклонила запрос; null — если прошёл. */
async function rejection(query: Promise<unknown>): Promise<string | null> {
  try {
    await query;
    return null;
  } catch (error) {
    const e = error as { message?: string; code?: string; cause?: { message?: string; code?: string } };
    const source = e.cause ?? e;
    return `${source.code ?? 'no-code'}: ${source.message ?? String(error)}`;
  }
}

// Отказ именно триггера: SQLSTATE 23001 (restrict_violation) и его текст, а не любая ошибка базы.
const APPEND_ONLY_GUARD = /^23001: таблица \S+ — только вставка/;
const DOCUMENTS_GUARD = /^23001: documents: /;

async function seedEveryJournalTable(w: World): Promise<{ purchaseId: string }> {
  const db = getDb();
  const now = w.ctx.purchaser.now;
  const purchaser = w.ctx.purchaser.actor;
  const [purchase] = await db.insert(documents).values({
    type: 'purchase', kind: 'self', number: 1, status: 'in_transit', locationId: w.loc.warehouse, toLocationId: w.loc.warehouse,
    supplierId: w.suppliers.meatYard, authorUserId: purchaser.userId, createdAt: now, sessionId: purchaser.sessionId,
    idempotencyKey: randomUUID(),
  }).returning();
  const [line] = await db.insert(documentLines).values({
    documentId: purchase.id, revision: 1, lineNo: 1, productId: w.products.rice, qty: 25, pricePerUnit: 10_000, createdAt: now,
  }).returning();
  await db.insert(documentPhotos).values({ documentId: purchase.id, revision: 1, fileId: await fakePhoto(w.ctx.purchaser), role: 'receipt' });
  await db.insert(documentEvents).values({ documentId: purchase.id, at: now, actorUserId: purchaser.userId, kind: 'created', toStatus: 'in_transit' });
  await db.insert(stockMovements).values({
    documentId: purchase.id, revision: 1, locationId: w.loc.warehouse, productId: w.products.rice, qtyDelta: 25, at: now,
  });
  const receiver = w.ctx.warehouse.actor;
  const [receipt] = await db.insert(documents).values({
    type: 'receipt', number: 1, status: 'received', locationId: w.loc.warehouse, sourceDocumentId: purchase.id,
    authorUserId: receiver.userId, isBlind: true, createdAt: now, sessionId: receiver.sessionId, idempotencyKey: randomUUID(),
  }).returning();
  const [invoice] = await db.insert(receiptInvoices).values({
    receiptId: receipt.id, revision: 1, invoiceNumber: 'A-1', createdBy: receiver.userId, createdAt: now,
  }).returning();
  await db.insert(receiptInvoiceLines).values({
    receiptInvoiceId: invoice.id, incomingLineId: line.id, productId: w.products.rice, invoiceQty: 25, invoicePrice: 10_000,
  });
  const [discrepancy] = await db.insert(discrepancies).values({
    source: 'receipt', receiptId: receipt.id, incomingDocumentId: purchase.id, locationId: w.loc.warehouse, status: 'open',
    isBlind: true, createdAt: now,
  }).returning();
  await db.insert(discrepancyLines).values({
    discrepancyId: discrepancy.id, productId: w.products.rice, expectedQty: 25, receivedQty: 24.5, diffQty: -0.5, withinTolerance: false,
  });
  const [alert] = await db.insert(alerts).values({
    type: 'receipt_discrepancy', status: 'open', dedupeKey: `receipt:${receipt.id}`, data: {}, createdAt: now,
  }).returning();
  await db.insert(alertEvents).values({ alertId: alert.id, at: now, kind: 'raised' });
  await db.insert(authAttempts).values({ kind: 'login', subject: 'admin', success: false, at: now });
  await db.insert(changeLog).values({ at: now, actorUserId: w.ctx.admin.actor.userId, entity: 'product', entityId: w.products.rice, action: 'create', after: {} });
  return { purchaseId: purchase.id };
}

describe('журнал нельзя переписать задним числом (история 80)', () => {
  let purchaseId: string;

  beforeEach(async () => {
    await resetDb();
    ({ purchaseId } = await seedEveryJournalTable(await makeWorld()));
  });

  it.each(APPEND_ONLY)('%s: UPDATE и DELETE отклоняет база, строка остаётся', async (table, column) => {
    const db = getDb();
    expect(await rejection(db.execute(sql.raw(`UPDATE "${table}" SET "${column}" = "${column}"`)))).toMatch(APPEND_ONLY_GUARD);
    expect(await rejection(db.execute(sql.raw(`DELETE FROM "${table}"`)))).toMatch(APPEND_ONLY_GUARD);
    const count = await db.execute<{ n: number }>(sql.raw(`SELECT count(*)::int AS n FROM "${table}"`));
    expect(count.rows[0].n).toBeGreaterThan(0);
  });

  it('documents: status, current_revision, accepted_at, cancelled_at меняются', async () => {
    const db = getDb();
    const at = new Date('2026-12-04T12:00:00Z');
    await db.update(documents).set({ status: 'received', currentRevision: 2, acceptedAt: at, cancelledAt: at }).where(eq(documents.id, purchaseId));
    const [row] = await db.select().from(documents).where(eq(documents.id, purchaseId));
    expect([row.status, row.currentRevision, row.acceptedAt?.toISOString()]).toEqual(['received', 2, at.toISOString()]);
  });

  it('documents: photo_flag ставится только из null в значение (D01)', async () => {
    const db = getDb();
    const byId = eq(documents.id, purchaseId);
    expect(await rejection(db.update(documents).set({ photoFlag: 'far' }).where(byId))).toBeNull();
    expect(await rejection(db.update(documents).set({ photoFlag: 'ok' }).where(byId))).toMatch(DOCUMENTS_GUARD);
    expect(await rejection(db.update(documents).set({ photoFlag: null }).where(byId))).toMatch(DOCUMENTS_GUARD);
    const [row] = await db.select().from(documents).where(byId);
    expect(row.photoFlag).toBe('far');
  });

  it('documents: шапка меняется только в UPDATE, где current_revision растёт ровно на 1 (D01)', async () => {
    const db = getDb();
    const byId = eq(documents.id, purchaseId);
    expect(await rejection(db.update(documents).set({
      invoiceNumber: 'A-2', receiptTotal: 5_000, noReceipt: true, totalMismatchReason: 'скидка', deliveryDate: '2026-12-05',
      deliveryNote: 'утром', supplierId: null, toLocationId: null, currentRevision: 2,
    }).where(byId))).toBeNull();
    expect(await rejection(db.update(documents).set({ deliveryNote: 'вечером' }).where(byId))).toMatch(DOCUMENTS_GUARD);
    expect(await rejection(db.update(documents).set({ invoiceNumber: 'A-3', currentRevision: 4 }).where(byId))).toMatch(DOCUMENTS_GUARD);
    expect(await rejection(db.update(documents).set({ number: 7, currentRevision: 3 }).where(byId))).toMatch(DOCUMENTS_GUARD);
    expect(await rejection(db.update(documents).set({ locationId: null as unknown as string, currentRevision: 3 }).where(byId))).toMatch(DOCUMENTS_GUARD);
    const [row] = await db.select().from(documents).where(byId);
    expect([row.invoiceNumber, row.receiptTotal, row.deliveryNote, row.currentRevision, row.number]).toEqual(['A-2', 5_000, 'утром', 2, 1]);
  });

  it('documents: current_revision меняется только ровно на +1 — откат к 1 и прыжок отклоняются', async () => {
    const db = getDb();
    const byId = eq(documents.id, purchaseId);
    expect(await rejection(db.update(documents).set({ currentRevision: 2 }).where(byId))).toBeNull();
    expect(await rejection(db.update(documents).set({ currentRevision: 1 }).where(byId))).toMatch(DOCUMENTS_GUARD);
    expect(await rejection(db.update(documents).set({ currentRevision: 5 }).where(byId))).toMatch(DOCUMENTS_GUARD);
    const [row] = await db.select().from(documents).where(byId);
    expect(row.currentRevision).toBe(2);
  });

  it('documents: любая другая колонка и DELETE отклоняются', async () => {
    const db = getDb();
    const byId = eq(documents.id, purchaseId);
    expect(await rejection(db.update(documents).set({ invoiceNumber: 'подмена' }).where(byId))).toMatch(DOCUMENTS_GUARD);
    expect(await rejection(db.update(documents).set({ number: 999 }).where(byId))).toMatch(DOCUMENTS_GUARD);
    expect(await rejection(db.update(documents).set({ status: 'done', receiptTotal: 1 }).where(byId))).toMatch(DOCUMENTS_GUARD);
    expect(await rejection(db.delete(documents).where(byId))).toMatch(DOCUMENTS_GUARD);
    const [row] = await db.select().from(documents).where(byId);
    expect([row.invoiceNumber, row.number, row.status]).toEqual([null, 1, 'in_transit']);
  });
});
