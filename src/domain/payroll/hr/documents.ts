// Кадровые документы (M-87): загрузка паспорта, патента, миграционной карты, договора; список; даты патента (M-101).
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { contractPeriods, employees, files, hrDocuments } from '@/db/schema';
import { autoClose } from '@/domain/alerts';
import { storePhotoInTx } from '@/domain/files';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { ok, recordEntityEvent, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { HR_EDIT_PERM, hrAccessOf, requireHrAccess } from './access';
import { isCalendarDate } from './dates';
import { hrAlertKey } from './keys';
import { mvdDeadlineOf } from './mvd';
import { HR_DOC_KINDS, type ContractPeriodRow, type HrAccess, type HrDocumentRow, type HrOverview } from './types';

const uuid = z.uuid('errors.field.invalid');
const dateField = z.string().refine(isCalendarDate, 'errors.field.invalid');
const REGION_MAX = 120;

const uploadSchema = z.object({
  idempotencyKey: z.string().min(1).max(100), employeeId: uuid, kind: z.enum(HR_DOC_KINDS), bytes: z.instanceof(Uint8Array), mimeType: z.string().max(100),
  consentGiven: z.literal(true, 'hr.err.consentRequired'),
});
export type UploadHrDocumentInput = z.input<typeof uploadSchema>;

/** Договор ведёт одна запись на сотрудника: к ней крепятся периоды; файл договора ложится в неё, пока она пуста. */
export async function contractRecordOf(tx: Tx, employeeId: Id): Promise<typeof hrDocuments.$inferSelect | null> {
  const [row] = await tx.select().from(hrDocuments).where(and(eq(hrDocuments.employeeId, employeeId), eq(hrDocuments.kind, 'contract'))).orderBy(asc(hrDocuments.createdAt)).limit(1);
  return row ?? null;
}

/**
 * Команда: файл кадрового документа с отметкой согласия. Загружают гл. бухгалтер и управляющий своей точки; даты управляющий не вводит и не видит.
 * Повтор ключа тем же автором — тот же документ, чужим — CONFLICT.
 */
export async function uploadHrDocument(ctx: Ctx, input: UploadHrDocumentInput): Promise<Result<{ hrDocumentId: Id }>> {
  const parsed = uploadSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const replayOf = async () => {
      const [existing] = await tx.select().from(hrDocuments).where(eq(hrDocuments.idempotencyKey, a.idempotencyKey));
      if (!existing) return null;
      if (existing.authorUserId !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
      return { ok: true as const, replayed: true, data: { hrDocumentId: existing.id } };
    };
    const early = await replayOf();
    if (early) return early;
    await requireHrAccess(tx, ctx, a.employeeId, 'hr.docs.upload');
    // Блокировка сотрудника, как в addContractPeriod: две одновременные загрузки договора не создадут две записи, а гонка того же ключа станет повтором.
    await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, a.employeeId)).for('update');
    const raced = await replayOf();
    if (raced) return raced;
    const stored = await storePhotoInTx(tx, ctx, { idempotencyKey: `${a.idempotencyKey}:file`, bytes: a.bytes, mimeType: a.mimeType, purpose: 'hr_document',
      exifTakenAt: null, fileModifiedAt: null });
    const emptyContract = a.kind === 'contract' ? await contractRecordOf(tx, a.employeeId) : null;
    let hrDocumentId: Id;
    if (emptyContract && emptyContract.fileId === null) {
      hrDocumentId = emptyContract.id;
      await tx.update(hrDocuments).set({ fileId: stored.fileId, consentGiven: true, idempotencyKey: a.idempotencyKey }).where(eq(hrDocuments.id, hrDocumentId));
    } else {
      const [row] = await tx.insert(hrDocuments).values({ employeeId: a.employeeId, kind: a.kind, fileId: stored.fileId, consentGiven: true, authorUserId: ctx.actor.userId,
        idempotencyKey: a.idempotencyKey, createdAt: ctx.now }).returning({ id: hrDocuments.id });
      hrDocumentId = row.id;
    }
    await recordEntityEvent(tx, ctx, { entity: 'hr_document', entityId: hrDocumentId, kind: 'uploaded', data: { employeeId: a.employeeId, docKind: a.kind } });
    return ok({ hrDocumentId });
  }));
}

const detailsSchema = z.object({ employeeId: uuid, validTo: dateField.nullable(), patentPayDue: dateField.nullable(),
  patentRegion: z.string().trim().max(REGION_MAX).nullable() });
export type PatentDetailsInput = z.input<typeof detailsSchema>;

/**
 * Команда: данные патента — конец патента, «оплачен по», регион (M-101). Запись патента заводится без файла, если его ещё не загружали.
 * Новая дата закрывает прежнюю тревогу этого срока сама (ключ тревоги несёт дату).
 */
export async function savePatentDetails(ctx: Ctx, input: PatentDetailsInput): Promise<Result<{ hrDocumentId: Id }>> {
  const parsed = detailsSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    await requireHrAccess(tx, ctx, a.employeeId, HR_EDIT_PERM);
    await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, a.employeeId)).for('update');
    const [last] = await tx.select().from(hrDocuments).where(and(eq(hrDocuments.employeeId, a.employeeId), eq(hrDocuments.kind, 'patent'))).orderBy(desc(hrDocuments.createdAt)).limit(1);
    const values = { validTo: a.validTo, patentPayDue: a.patentPayDue, patentRegion: a.patentRegion || null };
    let hrDocumentId: Id;
    if (last) {
      hrDocumentId = last.id;
      await tx.update(hrDocuments).set(values).where(eq(hrDocuments.id, last.id));
      if (last.patentPayDue && last.patentPayDue !== a.patentPayDue) await autoClose(tx, { dedupeKey: hrAlertKey(last.id, 'patent_pay', last.patentPayDue), reasonKey: 'hr.alert.closed.dateChanged', at: ctx.now });
      if (last.validTo && last.validTo !== a.validTo) await autoClose(tx, { dedupeKey: hrAlertKey(last.id, 'patent_end', last.validTo), reasonKey: 'hr.alert.closed.dateChanged', at: ctx.now });
    } else {
      const [row] = await tx.insert(hrDocuments).values({ employeeId: a.employeeId, kind: 'patent', ...values, consentGiven: false, authorUserId: ctx.actor.userId, createdAt: ctx.now })
        .returning({ id: hrDocuments.id });
      hrDocumentId = row.id;
    }
    await recordEntityEvent(tx, ctx, { entity: 'hr_document', entityId: hrDocumentId, kind: 'patent_saved', data: { ...values, before: last ? { validTo: last.validTo, patentPayDue: last.patentPayDue, patentRegion: last.patentRegion } : null } });
    return ok({ hrDocumentId });
  }));
}

/** Команда: что показывать в кадровом блоке карточки. Нет прав на сотрудника — FORBIDDEN. */
export async function getHrAccess(ctx: Ctx, input: { employeeId: Id }): Promise<Result<HrAccess>> {
  const parsed = z.object({ employeeId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const [employee] = await tx.select().from(employees).where(eq(employees.id, parsed.data.employeeId));
    if (!employee) fail('NOT_FOUND', 'payroll.err.employeeNotFound');
    const access = await hrAccessOf(tx, ctx, employee);
    if (!access.canUpload && !access.canView) fail('FORBIDDEN');
    return ok(access);
  }));
}

/** Команда: документы, периоды договора и отметка МВД сотрудника — тем, кто видит кадровые документы (управляющему — FORBIDDEN). */
export async function getHrOverview(ctx: Ctx, input: { employeeId: Id }): Promise<Result<HrOverview>> {
  const parsed = z.object({ employeeId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const employee = await requireHrAccess(tx, ctx, parsed.data.employeeId, 'hr.docs.view');
    const docs = await tx.select({ d: hrDocuments, mime: files.mime }).from(hrDocuments).leftJoin(files, eq(files.id, hrDocuments.fileId))
      .where(eq(hrDocuments.employeeId, employee.id)).orderBy(desc(hrDocuments.createdAt));
    const contract = await contractRecordOf(tx, employee.id);
    const periods = contract ? await tx.select().from(contractPeriods).where(eq(contractPeriods.hrDocumentId, contract.id)).orderBy(asc(contractPeriods.fromDate)) : [];
    const documents: HrDocumentRow[] = docs.map(({ d, mime }) => ({ id: d.id, kind: d.kind, fileId: d.fileId, mimeType: mime, consentGiven: d.consentGiven, validTo: d.validTo,
      patentPayDue: d.patentPayDue, patentRegion: d.patentRegion, createdAt: d.createdAt }));
    const periodRows: ContractPeriodRow[] = periods.map((p) => ({ id: p.id, kind: p.kind, fromDate: p.fromDate, toDate: p.toDate, createdAt: p.createdAt }));
    return ok({ documents, contractId: contract?.id ?? null, periods: periodRows, mvdNotifiedOn: employee.mvdNotifiedOn, mvdDeadline: await mvdDeadlineOf(employee) });
  }));
}
