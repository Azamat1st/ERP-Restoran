// Трудовой договор по периодам (M-101): «с — по», бессрочный — без «по»; продление — новый период, прежние остаются; пересечений нет.
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { contractPeriods, employees, hrDocuments } from '@/db/schema';
import { autoClose } from '@/domain/alerts';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { ok, recordEntityEvent, validationError, withTx } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import { HR_EDIT_PERM, requireHrAccess } from './access';
import { isCalendarDate } from './dates';
import { contractRecordOf } from './documents';
import { hrAlertKey } from './keys';
import { CONTRACT_PERIOD_KINDS } from './types';

const dateField = z.string().refine(isCalendarDate, 'errors.field.invalid');
const periodSchema = z.object({ idempotencyKey: z.string().min(1).max(100), employeeId: z.uuid('errors.field.invalid'), kind: z.enum(CONTRACT_PERIOD_KINDS),
  fromDate: dateField, toDate: dateField.nullable() });
export type ContractPeriodInput = z.input<typeof periodSchema>;

/** Периоды пересекаются, если каждый начинается не позже конца другого (пустой конец — бессрочно). */
const overlaps = (a: { fromDate: string; toDate: string | null }, b: { fromDate: string; toDate: string | null }): boolean =>
  (b.toDate === null || a.fromDate <= b.toDate) && (a.toDate === null || b.fromDate <= a.toDate);

/**
 * Команда: новый период договора. Первый — `start`, дальше только `extension`; пересечение с любым прежним — CONFLICT `hr.err.periodOverlap`.
 * Продление закрывает тревогу «конец договора» прежнего срока сама.
 */
export async function addContractPeriod(ctx: Ctx, input: ContractPeriodInput): Promise<Result<{ periodId: string }>> {
  const parsed = periodSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (a.toDate !== null && a.toDate < a.fromDate) return validationError(new z.ZodError([{ code: 'custom', path: ['toDate'], message: 'hr.err.periodEndBeforeStart', input: a.toDate }]));
  return catchFailure(() => withTx(async (tx) => {
    const replayOf = async () => {
      const [same] = await tx.select().from(contractPeriods).where(eq(contractPeriods.idempotencyKey, a.idempotencyKey));
      if (!same) return null;
      if (same.authorUserId !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { ok: true as const, replayed: true, data: { periodId: same.id } };
    };
    const early = await replayOf();
    if (early) return early;
    await requireHrAccess(tx, ctx, a.employeeId, HR_EDIT_PERM);
    await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, a.employeeId)).for('update');
    const raced = await replayOf(); // параллельный повтор того же ключа ждал блокировку: теперь это повтор, а не нарушение уникального индекса
    if (raced) return raced;
    let record = await contractRecordOf(tx, a.employeeId);
    if (!record) {
      [record] = await tx.insert(hrDocuments).values({ employeeId: a.employeeId, kind: 'contract', consentGiven: false, authorUserId: ctx.actor.userId, createdAt: ctx.now }).returning();
    }
    const existing = await tx.select().from(contractPeriods).where(eq(contractPeriods.hrDocumentId, record.id)).orderBy(asc(contractPeriods.fromDate));
    if (a.kind === 'start' && existing.length > 0) fail('VALIDATION', 'hr.err.contractStarted');
    if (a.kind === 'extension' && existing.length === 0) fail('VALIDATION', 'hr.err.noContract');
    if (existing.some((p) => overlaps(a, p))) fail('CONFLICT', 'hr.err.periodOverlap');
    const [row] = await tx.insert(contractPeriods).values({ hrDocumentId: record.id, kind: a.kind, fromDate: a.fromDate, toDate: a.toDate, authorUserId: ctx.actor.userId,
      idempotencyKey: a.idempotencyKey, createdAt: ctx.now }).returning({ id: contractPeriods.id });
    for (const p of existing) {
      if (p.toDate && p.toDate < a.fromDate) await autoClose(tx, { dedupeKey: hrAlertKey(record.id, 'contract_end', p.toDate), reasonKey: 'hr.alert.closed.extended', at: ctx.now });
    }
    await recordEntityEvent(tx, ctx, { entity: 'hr_document', entityId: record.id, kind: 'contract_period_added', data: { periodKind: a.kind, fromDate: a.fromDate, toDate: a.toDate } });
    return ok({ periodId: row.id });
  }));
}
