// «На карту» по файлу 1С для ведомости и обзор месяца для экрана бухгалтера по ИП (M-79, M-100).
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { isMonth } from '../shared';

/** Для месяца действует последний файл ИП: строки старых файлов в ведомость, реестр и налоги не идут. `row` — алиас `official_pay_rows`. */
export const latestOfficialFileSql = (row: string): SQL => sql.raw(`${row}.file_id = (select ${row}_f.id from official_pay_files ${row}_f where ${row}_f.legal_entity_id = ${row}.legal_entity_id and ${row}_f.month = ${row}.month order by ${row}_f.created_at desc, ${row}_f.id desc limit 1)`);
const LATEST = latestOfficialFileSql('r');

/**
 * Начисленные налоги ИП из 1С (R52, решение 8.1): производная таблица `(legal_entity_id, month, ndfl, contributions)` по всем строкам
 * действующего файла ИП за месяц — сопоставленным и нет: налог ИП начислен, разобран ли сотрудник или нет. Алиасы — `ot_`.
 */
export const officialTaxAccruedSql = (): SQL => sql`(select ot_r.legal_entity_id, ot_r.month, sum(ot_r.ndfl)::bigint as ndfl, sum(ot_r.contributions)::bigint as contributions
  from official_pay_rows ot_r where ${latestOfficialFileSql('ot_r')} group by ot_r.legal_entity_id, ot_r.month)`;

/** «На карту» по сотруднику за месяц (копейки) из действующих файлов; нет файла — нет записи. Читает ведомость. */
export async function cardPlannedByEmployee(tx: Tx, month: string, employeeIds: readonly Id[]): Promise<Map<Id, number>> {
  if (employeeIds.length === 0) return new Map();
  const res = await tx.execute(sql`select r.employee_id::text as id, sum(r.card_amount)::bigint as total from official_pay_rows r
    where r.month = ${month} and r.employee_id in (${sql.join(employeeIds.map((id) => sql`${id}::uuid`), sql`, `)}) and ${LATEST} group by r.employee_id`);
  return new Map((res.rows as { id: string; total: string }[]).map((r) => [r.id, Number(r.total)]));
}

export type OfficialUnmatchedRow = { rowId: Id; rowNo: number; fullName: string; inn: string | null; legalEntityId: Id };
export type OfficialMonth = { month: string; filesCount: number; matched: number; unmatched: number; cardTotal: number; unmatchedRows: OfficialUnmatchedRow[]; legalEntities: { id: Id; name: string }[] };

const monthSchema = z.object({ month: z.string().refine(isMonth, 'errors.field.invalid'), legalEntityId: z.uuid('errors.field.invalid').optional() });

/** Обзор месяца для экрана: сколько строк сопоставлено, сколько ждёт «разобрать», сумма «на карту». Бух. по ИП — только свои ИП; чужое ИП — FORBIDDEN. */
export async function getOfficialMonth(ctx: Ctx, input: z.input<typeof monthSchema>): Promise<Result<OfficialMonth>> {
  const parsed = monthSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const role = ctx.actor.role;
  if (role !== 'admin' && role !== 'chief_accountant' && role !== 'ip_accountant') return err('FORBIDDEN');
  const own = role === 'ip_accountant' ? (ctx.actor.legalEntityIds ?? []) : null;
  const wanted = parsed.data.legalEntityId;
  if (wanted && own && !own.includes(wanted)) return err('FORBIDDEN');
  const ids = wanted ? [wanted] : own;
  if (ids && ids.length === 0) return ok({ month: parsed.data.month, filesCount: 0, matched: 0, unmatched: 0, cardTotal: 0, unmatchedRows: [], legalEntities: [] });
  const scope = ids ? sql`r.legal_entity_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`true`;
  return withTx(async (tx) => {
    const res = await tx.execute(sql`select r.id::text as id, r.row_no, r.full_name, r.employee_inn, r.legal_entity_id::text as le, r.employee_id is not null as matched, r.card_amount::bigint as card
      from official_pay_rows r where r.month = ${parsed.data.month} and ${scope} and ${LATEST} order by r.legal_entity_id, r.row_no`);
    const rows = res.rows as { id: string; row_no: number; full_name: string; employee_inn: string | null; le: string; matched: boolean; card: string }[];
    const les = await tx.execute(sql`select l.id::text as id, l.name from legal_entities l where ${ids ? sql`l.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`true`} order by l.name`);
    const files = await tx.execute(sql`select count(*)::int as n from official_pay_files f where f.month = ${parsed.data.month} and ${ids ? sql`f.legal_entity_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`true`}`);
    return ok<OfficialMonth>({ month: parsed.data.month, filesCount: Number((files.rows[0] as { n: number }).n), matched: rows.filter((r) => r.matched).length, unmatched: rows.filter((r) => !r.matched).length,
      cardTotal: rows.filter((r) => r.matched).reduce((s, r) => s + Number(r.card), 0),
      unmatchedRows: rows.filter((r) => !r.matched).map((r) => ({ rowId: r.id, rowNo: r.row_no, fullName: r.full_name, inn: r.employee_inn, legalEntityId: r.le })),
      legalEntities: (les.rows as { id: string; name: string }[]).map((l) => ({ id: l.id, name: l.name })) });
  });
}
