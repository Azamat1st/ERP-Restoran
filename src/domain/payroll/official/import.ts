// Импорт файла 1С с официальной частью зарплаты ИП (M-79) и «разобрать» несопоставленных строк.
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { employees, officialPayFiles, officialPayRows } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { isMonth } from '../shared';
import { parseOfficialPayFile, type OfficialPayLine, type OfficialRowError } from './parse';

const uuid = z.uuid('errors.field.invalid');
const importSchema = z.object({
  legalEntityId: uuid, month: z.string().refine(isMonth, 'errors.field.invalid'), fileName: z.string().max(200).nullish(), confirmReplace: z.boolean().optional(),
});
export type ImportOfficialPayInput = z.input<typeof importSchema> & { bytes: Uint8Array };
/** Две и больше строки одного сотрудника в файле: суммы складываются, на экране — предупреждение. */
export type OfficialDuplicate = { fullName: string; rows: number[] };
/** Что изменится при замене файла: строк и «на карту» было/стало, у кого «на карту» стало меньше. */
export type ReplaceDiff = { rowsWas: number; rowsNow: number; cardWas: number; cardNow: number; decreased: { employeeId: Id; fullName: string; was: number; now: number }[] };
/**
 * `confirmRequired` — файл НЕ записан: по ведомости месяца уже есть выплаты или она утверждена, замену подтверждает гл. бухгалтер
 * (повтор с `confirmReplace: true`); `fileId` пуст.
 */
export type ImportOfficialPayResult = { fileId: Id | null; rows: number; matched: number; unmatched: number; replayed?: boolean; duplicates: OfficialDuplicate[]; confirmRequired?: true; diff?: ReplaceDiff };
/** Предпросмотра нет: файл с ошибками строк не принимается вовсе, список ошибок — в `meta.errors`. */
export type OfficialImportErrors = { errors: OfficialRowError[] };

const normName = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

type Person = { id: Id; fullName: string; inn: string | null };

/** Сопоставление: ИНН (если однозначен), затем ФИО (если однозначно); иначе — «разобрать». */
export function matchOfficialLine(line: Pick<OfficialPayLine, 'fullName' | 'inn'>, people: readonly Person[]): Id | null {
  if (line.inn) {
    const byInn = people.filter((p) => p.inn === line.inn);
    if (byInn.length === 1) return byInn[0].id;
    if (byInn.length > 1) return null;
  }
  const byName = people.filter((p) => normName(p.fullName) === normName(line.fullName));
  return byName.length === 1 ? byName[0].id : null;
}

type NewRow = { rowNo: number; fullName: string; employeeInn: string | null; cardAmount: number; ndfl: number; contributions: number; employeeId: Id | null; resolvedByUserId: Id | null; resolvedAt: Date | null };
type OldRow = { rowNo: number; fullName: string; employeeInn: string | null; cardAmount: number; employeeId: Id | null; resolvedByUserId: Id | null; resolvedAt: Date | null };

/** Файл, который сейчас действует за месяц: последний по времени (то же правило, что `LATEST` в plan.ts). */
async function effectiveFile(tx: Tx, legalEntityId: Id, month: string) {
  const [f] = await tx.select().from(officialPayFiles).where(and(eq(officialPayFiles.legalEntityId, legalEntityId), eq(officialPayFiles.month, month)))
    .orderBy(desc(officialPayFiles.createdAt), desc(officialPayFiles.id)).limit(1);
  return f ?? null;
}

/** Ручные сопоставления прежнего файла переезжают на строки нового с тем же ИНН (или ФИО), если они остались без сотрудника. */
function carryManual(rows: readonly NewRow[], old: readonly OldRow[]): NewRow[] {
  const manual = old.filter((o) => o.employeeId && o.resolvedByUserId);
  return rows.map((r) => {
    if (r.employeeId) return r;
    const hit = manual.find((o) => (r.employeeInn && o.employeeInn === r.employeeInn) || normName(o.fullName) === normName(r.fullName));
    return hit ? { ...r, employeeId: hit.employeeId, resolvedByUserId: hit.resolvedByUserId, resolvedAt: hit.resolvedAt } : r;
  });
}

function findDuplicates(rows: readonly NewRow[]): OfficialDuplicate[] {
  const groups = new Map<string, NewRow[]>();
  for (const r of rows) {
    const key = r.employeeId ?? `${r.employeeInn ?? ''}|${normName(r.fullName)}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => ({ fullName: g[0].fullName, rows: g.map((r) => r.rowNo) }));
}

const cardByEmployee = (rows: readonly { employeeId: Id | null; cardAmount: number }[]): Map<Id, number> => {
  const m = new Map<Id, number>();
  for (const r of rows) if (r.employeeId) m.set(r.employeeId, (m.get(r.employeeId) ?? 0) + r.cardAmount);
  return m;
};

async function buildDiff(tx: Tx, old: readonly OldRow[], next: readonly NewRow[]): Promise<ReplaceDiff> {
  const was = cardByEmployee(old); const now = cardByEmployee(next);
  const sum = (m: Map<Id, number>) => [...m.values()].reduce((s, v) => s + v, 0);
  const dropped = [...was].filter(([id, v]) => (now.get(id) ?? 0) < v);
  const names = dropped.length ? await tx.select({ id: employees.id, fullName: employees.fullName }).from(employees).where(inArray(employees.id, dropped.map(([id]) => id))) : [];
  const nameOf = new Map(names.map((n) => [n.id, n.fullName]));
  return { rowsWas: old.length, rowsNow: next.length, cardWas: sum(was), cardNow: sum(now),
    decreased: dropped.map(([id, v]) => ({ employeeId: id, fullName: nameOf.get(id) ?? '', was: v, now: now.get(id) ?? 0 })).sort((a, b) => a.fullName.localeCompare(b.fullName)) };
}

/** По ведомости этого ИП за месяц есть действующие выплаты или утверждена (утверждена/выплачена/закрыта) ведомость со строками его сотрудников. */
async function isMonthLocked(tx: Tx, legalEntityId: Id, month: string): Promise<boolean> {
  const res = await tx.execute(sql`select (
    exists (select 1 from payroll_payouts p join employees e on e.id = p.employee_id where p.month = ${month} and p.status = 'active' and (p.legal_entity_id = ${legalEntityId}::uuid or e.employer_legal_entity_id = ${legalEntityId}::uuid))
    or exists (select 1 from payroll_sheets s join payroll_sheet_lines l on l.sheet_id = s.id and l.revision = s.current_revision join employees e on e.id = l.employee_id
      where s.month = ${month} and s.status in ('approved', 'paid', 'closed') and e.employer_legal_entity_id = ${legalEntityId}::uuid)) as locked`);
  return (res.rows[0] as { locked: boolean }).locked;
}

/**
 * Загрузить файл 1С за месяц для ИП. Права — `payroll.official.import` на это ИП (бух. по ИП — только своё, чужое — FORBIDDEN).
 * Тот же файл (sha256), если он действует, — прежний результат с `replayed: true`; файл, который уже был, но не действует (А → Б → А), — CONFLICT
 * `olderFile` (честнее, чем молча заменить: новее загруженный файл продолжает действовать). Новый файл за месяц заменяет прежний в ведомости,
 * а ручные сопоставления переезжают на него. Если по ведомости месяца уже есть выплаты или она утверждена, замену делает только гл. бухгалтер
 * (админ) и только с `confirmReplace: true`; без подтверждения — `confirmRequired` с расхождением, бух. по ИП — CONFLICT `locked`.
 */
export async function importOfficialPay(ctx: Ctx, input: ImportOfficialPayInput): Promise<Result<ImportOfficialPayResult>> {
  const parsed = importSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'payroll.official.import', { legalEntityId: a.legalEntityId })) return err('FORBIDDEN');
  const file = await parseOfficialPayFile('erp_template', input.bytes);
  if (!file.ok) return file;
  if (file.data.errors.length > 0) return err('VALIDATION', 'payroll.official.err.rows', { meta: { errors: file.data.errors } });
  const sha256 = createHash('sha256').update(input.bytes).digest('hex');
  return catchFailure(() => withTx(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7003, hashtext(${`${a.legalEntityId}:${a.month}`}))`);
    const [same] = await tx.select().from(officialPayFiles).where(and(eq(officialPayFiles.legalEntityId, a.legalEntityId), eq(officialPayFiles.month, a.month), eq(officialPayFiles.sha256, sha256)));
    const current = await effectiveFile(tx, a.legalEntityId, a.month);
    if (same && current && same.id !== current.id) return err('CONFLICT', 'payroll.official.err.olderFile');
    if (same) {
      const rows = await tx.select({ employeeId: officialPayRows.employeeId }).from(officialPayRows).where(eq(officialPayRows.fileId, same.id));
      const matched = rows.filter((r) => r.employeeId).length;
      return { ok: true as const, replayed: true, data: { fileId: same.id, rows: rows.length, matched, unmatched: rows.length - matched, replayed: true, duplicates: [] } };
    }
    const people = await tx.select({ id: employees.id, fullName: employees.fullName, inn: employees.inn }).from(employees)
      .where(and(eq(employees.employerLegalEntityId, a.legalEntityId), eq(employees.employment, 'official'), inArray(employees.status, ['active', 'dismissed'])));
    const old: OldRow[] = current ? await tx.select().from(officialPayRows).where(eq(officialPayRows.fileId, current.id)) : [];
    const lines: NewRow[] = carryManual(file.data.lines.map((l) => ({ rowNo: l.rowNo, fullName: l.fullName, employeeInn: l.inn, cardAmount: l.card, ndfl: l.ndfl, contributions: l.contributions,
      employeeId: matchOfficialLine(l, people), resolvedByUserId: null, resolvedAt: null })), old);
    const matched = lines.filter((v) => v.employeeId).length;
    const duplicates = findDuplicates(lines);
    if (await isMonthLocked(tx, a.legalEntityId, a.month)) {
      const mayReplace = ctx.actor.role === 'chief_accountant' || ctx.actor.role === 'admin';
      if (!mayReplace) return err('CONFLICT', 'payroll.official.err.locked');
      if (!a.confirmReplace) return ok<ImportOfficialPayResult>({ fileId: null, rows: lines.length, matched, unmatched: lines.length - matched, duplicates, confirmRequired: true, diff: await buildDiff(tx, old, lines) });
    }
    const [row] = await tx.insert(officialPayFiles).values({ legalEntityId: a.legalEntityId, month: a.month, sha256, fileName: a.fileName ?? null, rowsTotal: lines.length,
      authorUserId: ctx.actor.userId, createdAt: ctx.now }).returning({ id: officialPayFiles.id });
    await tx.insert(officialPayRows).values(lines.map((l) => ({ ...l, fileId: row.id, legalEntityId: a.legalEntityId, month: a.month, createdAt: ctx.now })));
    return ok<ImportOfficialPayResult>({ fileId: row.id, rows: lines.length, matched, unmatched: lines.length - matched, duplicates });
  }));
}

const resolveSchema = z.object({ rowId: uuid, employeeId: uuid });

/** «Разобрать»: привязать несопоставленную строку действующего файла к официальному сотруднику того же ИП. Один раз; повтор с тем же сотрудником — без изменений. */
export async function resolveOfficialRow(ctx: Ctx, input: z.input<typeof resolveSchema>): Promise<Result<{ rowId: Id; employeeId: Id }>> {
  const parsed = resolveSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  return catchFailure(() => withTx(async (tx) => {
    const [row] = await tx.select().from(officialPayRows).where(eq(officialPayRows.id, parsed.data.rowId)).for('update');
    if (!row) return err('NOT_FOUND');
    if (!can(ctx.actor, 'payroll.official.import', { legalEntityId: row.legalEntityId })) return err('FORBIDDEN');
    const current = await effectiveFile(tx, row.legalEntityId, row.month);
    if (current?.id !== row.fileId) return err('CONFLICT', 'payroll.official.err.rowStale');
    if (row.employeeId === parsed.data.employeeId) return { ok: true as const, replayed: true, data: { rowId: row.id, employeeId: row.employeeId } };
    if (row.employeeId) return err('CONFLICT', 'payroll.official.err.rowResolved');
    const [emp] = await tx.select({ employment: employees.employment, employer: employees.employerLegalEntityId }).from(employees).where(eq(employees.id, parsed.data.employeeId));
    if (!emp || emp.employment !== 'official' || emp.employer !== row.legalEntityId) fail('VALIDATION', 'payroll.official.err.employeeNotOfficial', { fields: { employeeId: 'payroll.official.err.employeeNotOfficial' } });
    await tx.update(officialPayRows).set({ employeeId: parsed.data.employeeId, resolvedByUserId: ctx.actor.userId, resolvedAt: ctx.now }).where(eq(officialPayRows.id, row.id));
    return ok({ rowId: row.id, employeeId: parsed.data.employeeId });
  }));
}
