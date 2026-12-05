import { inLocalDaysSql } from '@/domain/platform/businessDaySql';
import { sql } from 'drizzle-orm';
import { SUGGESTION_STATUSES } from '@/domain/platform/types';
import { iso, sqlReport, str, where } from '../queries/sql';
import type { FilterValues, ReportDefinition } from '../types';
import { adminOnly, col, LOCATION, noScope, PERIOD, statusFilter, title } from './common';

/** Ключ сортировки «новые сверху»: движок идёт по возрастанию sort_key, поэтому время вычитается из большой константы. */
const NEWEST_FIRST_BASE = 99_999_999_999;
const SORT_KEY_WIDTH = 12;
/** Подпись ссылки на фото — без перевода: короткий id файла. */
const PHOTO_LABEL_LENGTH = 8;

/** Период — дни в часовом поясе бизнеса (§3), пояс берётся из настроек. */
function period(f: FilterValues) {
  const p = f.period as { from?: string; to?: string } | null | undefined;
  return p?.from && p?.to
    ? inLocalDaysSql(sql`s.created_at`, p, sql`(SELECT timezone FROM settings LIMIT 1)`) : null;
}

/** Предложения (§12). Запрос — таск 06. Отчёт только для админов, области автора нет. */
export const suggestions: ReportDefinition = {
  id: 'suggestions', titleKey: title('suggestions'), access: adminOnly, scope: noScope,
  columns: [col('date', 'datetime'), col('author', 'text'), col('recordedBy', 'text'), col('role', 'status', { enumKey: 'common.role' }),
    col('location', 'text'), col('screen', 'text'), col('text', 'text'), col('photo', 'link'),
    col('status', 'status', { enumKey: 'common.suggestionStatus' }), col('reply', 'text'), col('changedBy', 'text'), col('changedAt', 'datetime')],
  filters: [PERIOD, LOCATION, statusFilter(SUGGESTION_STATUSES, 'common.suggestionStatus')],
  query: sqlReport({
    base: ({ filters: f }) => sql`
      SELECT s.id::text AS row_id,
        lpad((${NEWEST_FIRST_BASE} - floor(extract(epoch FROM s.created_at)))::bigint::text, ${SORT_KEY_WIDTH}, '0') AS sort_key,
        s.created_at, coalesce(au.full_name, wk.full_name) AS author,
        CASE WHEN s.author_worker_id IS NOT NULL THEN rec.full_name END AS recorded_by,
        s.role, l.name AS location, s.screen, s.text, s.photo_file_id::text AS photo_file_id, s.status, s.reply,
        ch.full_name AS changed_by, s.status_changed_at
      FROM suggestions s
        LEFT JOIN users au ON au.id = s.author_user_id
        LEFT JOIN workers wk ON wk.id = s.author_worker_id
        JOIN users rec ON rec.id = s.recorded_by_user_id
        LEFT JOIN users ch ON ch.id = s.status_changed_by
        LEFT JOIN locations l ON l.id = s.location_id
      ${where([
        period(f),
        str(f.location) && sql`s.location_id = ${f.location}`,
        str(f.status) && sql`s.status = ${f.status}`,
      ])}`,
    toRow: (r) => ({ id: r.row_id, date: iso(r.created_at), author: r.author ?? null, recordedBy: r.recorded_by ?? null, role: r.role ?? null,
      location: r.location ?? null, screen: r.screen, text: r.text,
      photo: r.photo_file_id ? { text: String(r.photo_file_id).slice(0, PHOTO_LABEL_LENGTH), href: `/api/files/${r.photo_file_id}` } : null,
      status: r.status, reply: r.reply ?? null, changedBy: r.changed_by ?? null, changedAt: iso(r.status_changed_at) }),
  }),
};
