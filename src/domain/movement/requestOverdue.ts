// Просрочка «Нужно к» (R28, R27.1): фоновая проверка поднимает request_overdue и закрывает её, когда заявка завершена.
import { sql } from 'drizzle-orm';
import { askExplanation, autoClose, raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog/settings';
import type { Tx } from '@/domain/platform';
import { dayEndSql } from '@/domain/platform/businessDaySql';
import type { Id, SysCtx } from '@/domain/platform/types';
import { REQUEST_OVERDUE_KEY_PREFIX } from './overdueKey';
import { requestStatuses } from './requests';

export { REQUEST_OVERDUE_KEY_PREFIX } from './overdueKey';
const OPEN_STATUSES = new Set(['submitted', 'in_progress']);
const FINISHED_LINE_STATES = new Set(['received', 'purchased', 'closed']);
const toDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));
/**
 * Сколько дней после конца «Нужно к» заявка ещё попадает в проход. Открытая заявка получает тревогу в первом же проходе
 * (раз в 15 минут) и дальше выбирается только через свою тревогу; окно — запас на простой сервера. Завершённая заявка
 * (статус выводится при чтении, колонка его не знает) выпадает из прохода по окну — выборка не растёт с историей.
 */
const LATE_WINDOW_DAYS = 7;

type Late = { id: Id; number: number; location_id: Id; location_name: string; due: Date | string };

/** Единственный назначенный по открытым задачам заявки; нет назначенного — единственный, кто взял; иначе никого (решение 4 части C). */
async function responsibleOf(tx: Tx, requestId: Id): Promise<{ userId: Id; name: string } | null> {
  const { rows } = await tx.execute<{ assigned: string[] | null; taken: string[] | null }>(sql`
    SELECT array_agg(DISTINCT t.assigned_to::text) FILTER (WHERE t.assigned_to IS NOT NULL) AS assigned,
      array_agg(DISTINCT t.taken_by::text) FILTER (WHERE t.taken_by IS NOT NULL) AS taken
    FROM purchase_tasks t JOIN request_lines rl ON rl.id = t.request_line_id
    WHERE rl.request_id = ${requestId} AND t.status IN ('open', 'in_progress')`);
  const { assigned, taken } = rows[0] ?? { assigned: null, taken: null };
  const userId = assigned?.length === 1 ? assigned[0] : !assigned?.length && taken?.length === 1 ? taken[0] : null;
  if (!userId) return null;
  const { rows: [u] } = await tx.execute<{ full_name: string }>(sql`SELECT full_name FROM users WHERE id = ${userId}`);
  return { userId, name: u?.full_name ?? '' };
}

/** Внутренняя (registerJob `movement.requestOverdueCheck`): поднять просрочку по открытым заявкам, закрыть по завершённым; checked — сколько заявок в проходе. */
export async function runRequestOverdueCheck(tx: Tx, sys: SysCtx): Promise<{ raised: number; checked: number }> {
  const tz = (await getSettings()).timezone;
  const { rows: late } = await tx.execute<Late>(sql`
    SELECT r.id::text AS id, r.number, r.location_id::text AS location_id, l.name AS location_name, ${dayEndSql(sql`r.needed_by`, tz)} AS due
    FROM requests r JOIN locations l ON l.id = r.location_id
    WHERE r.needed_by IS NOT NULL AND r.status NOT IN ('closed', 'cancelled', 'done')
      AND ${dayEndSql(sql`r.needed_by`, tz)} <= ${sys.now.toISOString()}::timestamptz
      AND ${dayEndSql(sql`r.needed_by`, tz)} > ${sys.now.toISOString()}::timestamptz - make_interval(days => ${LATE_WINDOW_DAYS}::int)
      AND NOT EXISTS (SELECT 1 FROM alerts ro_a WHERE ro_a.dedupe_key = ${REQUEST_OVERDUE_KEY_PREFIX} || r.id::text)`);
  const { rows: open } = await tx.execute<{ dedupe_key: string }>(sql`
    SELECT dedupe_key FROM alerts WHERE type = 'request_overdue' AND status IN ('open', 'waiting_explanation')`);
  const openIds = open.map((a) => a.dedupe_key.slice(REQUEST_OVERDUE_KEY_PREFIX.length));
  const statuses = await requestStatuses(tx, [...late.map((r) => r.id), ...openIds]);
  let raised = 0;
  for (const r of late) {
    const snap = statuses.get(r.id);
    if (!snap || !OPEN_STATUSES.has(snap.status)) continue;
    const who = await responsibleOf(tx, r.id);
    const openLines = Object.values(snap.lines).filter((l) => !FINISHED_LINE_STATES.has(l.state)).length;
    const { alertId, created } = await raise(tx, { type: 'request_overdue', dedupeKey: `${REQUEST_OVERDUE_KEY_PREFIX}${r.id}`, at: sys.now,
      locationId: r.location_id, responsibleUserId: who?.userId ?? null,
      data: { number: String(r.number), location: r.location_name, neededBy: toDate(r.due).toISOString(), openLines, assignee: who?.name ?? '' } });
    if (!created) continue;
    raised += 1;
    // Просьба объяснить — сразу, тем же путём, что кнопка «Спросить закупщика» (R27.1, по G2).
    if (who) await askExplanation(tx, { alertId, type: 'request_overdue', responsibleUserId: who.userId, at: sys.now, actorUserId: null, question: null });
  }
  for (const id of openIds) {
    const status = statuses.get(id)?.status;
    if (status && OPEN_STATUSES.has(status)) continue;
    await autoClose(tx, { dedupeKey: `${REQUEST_OVERDUE_KEY_PREFIX}${id}`, reasonKey: 'movement.alert.requestFinished', at: sys.now });
  }
  return { raised, checked: late.length };
}
