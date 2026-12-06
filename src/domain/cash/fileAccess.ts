// Файлы смены (Z-отчёт, чек расхода — фото или PDF): кто их открывает и какие файлы смена держит живыми. Правила владельца `cash`,
// их зовёт модуль `files` (`readPhoto`, `deleteOrphanPhotos`).
import { and, eq, exists, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { dailyReports, shiftDrafts, shiftLines, shifts, zReports } from '@/db/schema';
import type { Ctx, Id } from '@/domain/platform/types';
import { canRead } from './shared';

/** Файл Z-отчёта или строки смены открывают все, кому `cash` открывает отчёт дня этой смены (`canRead`): своя точка, гл. бухгалтер, учредитель. */
export async function canSeeShiftFile(ctx: Ctx, fileId: Id): Promise<boolean> {
  const db = getDb();
  const rows = await db.selectDistinct({ locationId: dailyReports.locationId }).from(shifts)
    .innerJoin(dailyReports, eq(dailyReports.id, shifts.reportId))
    .where(or(
      exists(db.select({ one: sql`1` }).from(zReports).where(and(eq(zReports.shiftId, shifts.id), eq(zReports.photoFileId, fileId)))),
      exists(db.select({ one: sql`1` }).from(shiftLines).where(and(eq(shiftLines.shiftId, shifts.id), eq(shiftLines.photoFileId, fileId))))));
  return rows.some((r) => canRead(ctx, r.locationId));
}

/**
 * SQL-условие «смена держит файл»: Z-отчёт, строка смены (любой ревизии) или черновик смены (`shift_drafts.payload.lines[].photoFileId`,
 * файл приложен, смена ещё не сдана). Такие файлы уборка сирот не трогает. Алиасы — `sf_`.
 */
export function shiftFileRefSql(fileIdExpr: SQL | AnyColumn): SQL {
  return sql`(EXISTS (SELECT 1 FROM ${zReports} sf_z WHERE sf_z.photo_file_id = ${fileIdExpr})
    OR EXISTS (SELECT 1 FROM ${shiftLines} sf_l WHERE sf_l.photo_file_id = ${fileIdExpr})
    OR EXISTS (SELECT 1 FROM ${shiftDrafts} sf_d WHERE sf_d.payload -> 'lines' @> jsonb_build_array(jsonb_build_object('photoFileId', (${fileIdExpr})::text))))`;
}
