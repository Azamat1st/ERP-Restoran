// Внезапная «Проверка» кассы точки или денег менеджера (M-26, ТЗ:412): слепой пересчёт → разница с учётом сохранена; выше порога — `cash_discrepancy`.
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { cashAudits, locations, moneyDocs, users } from '@/db/schema';
import { raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { catchFailure } from '@/domain/ledger/failure';
import { createMoneyDoc, ensurePlace, transitionMoneyDoc } from '@/domain/money';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { loadPoint } from '../shared';
import { managerPlace, placeBalance } from '../transfers/shared';

const uuid = z.uuid('errors.field.invalid');
const spotSchema = z.object({
  idempotencyKey: uuid,
  target: z.discriminatedUnion('kind', [z.object({ kind: z.literal('point'), locationId: uuid }), z.object({ kind: z.literal('manager'), userId: uuid })]),
  /** Насчитано слепо: учёт до записи этого числа не показывается. Не меньше копейки — у денежного документа сумма положительная. */
  counted: z.number().int('errors.field.invalid').min(1, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid'),
  witnessUserId: uuid.nullish(),
});

export type SpotCheckResult = { docId: Id; number: number; auditId: Id; counted: Money; book: Money; diff: Money; replayed: boolean };

/** Проводит «Проверку» (документ `cash_audit`): учёт читается после записи пересчёта; разница выше порога расхождения — тревога. */
export async function runCashCheck(ctx: Ctx, input: z.input<typeof spotSchema>): Promise<Result<SpotCheckResult>> {
  const parsed = spotSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'cash.audit.run')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const [existing] = await tx.select({ doc: moneyDocs, audit: cashAudits }).from(moneyDocs).innerJoin(cashAudits, eq(cashAudits.moneyDocId, moneyDocs.id))
      .where(and(eq(moneyDocs.idempotencyKey, a.idempotencyKey), eq(moneyDocs.authorUserId, ctx.actor.userId)));
    if (existing) return { ok: true as const, replayed: true, data: { docId: existing.doc.id, number: existing.doc.number, auditId: existing.audit.id, counted: existing.audit.counted, book: existing.audit.book, diff: existing.audit.diff, replayed: true } };
    let placeId: Id; let label: string; let locationId: Id | null = null;
    if (a.target.kind === 'point') {
      const point = await loadPoint(tx, a.target.locationId);
      if (!point) return err('NOT_FOUND', 'cash.err.pointNotFound');
      placeId = await ensurePlace(tx, { kind: 'point_till', locationId: point.id }, ctx.now); label = point.name; locationId = point.id;
    } else {
      const [manager] = await tx.select({ name: users.fullName, role: users.role }).from(users).where(eq(users.id, a.target.userId));
      if (!manager || manager.role !== 'cash_manager') return err('NOT_FOUND', 'cashctl.err.managerNotFound');
      placeId = await managerPlace(tx, a.target.userId, ctx.now); label = manager.name;
    }
    const book = await placeBalance(tx, placeId);
    const created = await createMoneyDoc(tx, ctx, { type: 'cash_audit', amount: a.counted, toPlaceId: null, locationId, idempotencyKey: a.idempotencyKey });
    if (created.replayed) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
    await transitionMoneyDoc(tx, ctx, { docId: created.id, to: 'done' });
    const diff = a.counted - book;
    const [row] = await tx.insert(cashAudits).values({ moneyDocId: created.id, placeId, counted: a.counted, book, diff, witnessUserId: a.witnessUserId ?? ctx.actor.userId, at: ctx.now }).returning({ id: cashAudits.id });
    const settings = await getSettings();
    if (Math.abs(diff) > settings.thresholds.cashDiscrepancyCommentMax) {
      const [point] = locationId ? await tx.select({ name: locations.name }).from(locations).where(eq(locations.id, locationId)) : [];
      await raise(tx, { type: 'cash_discrepancy', dedupeKey: `cash_discrepancy:${row.id}`, at: ctx.now, locationId, documentId: null,
        data: { auditId: row.id, location: point?.name ?? label, date: ctx.now.toISOString().slice(0, 10), amount: diff, comment: '' } });
    }
    return ok<SpotCheckResult>({ docId: created.id, number: created.number, auditId: row.id, counted: a.counted, book, diff, replayed: false });
  }));
}
