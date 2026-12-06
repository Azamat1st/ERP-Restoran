// Счётчики колокольчика и меню (история 60): у каждой роли — свои дела; уведомления — свои непрочитанные.
import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { documents } from '@/db/schema';
import { ok } from '@/domain/platform';
import { purchaserTaskSql } from '@/domain/purchasing';
import type { Ctx, Result } from '@/domain/platform/types';
import { awaitingReceiptWhere } from './awaiting';
import type { Badges } from './types';

const NONE = sql`0`;

/**
 * Админ — открытые тревоги (в том числе ждущие объяснения), новые предложения; закупщик — свободные и свои задачи;
 * сотрудник — просьбы объяснить; точка (у админа — выбранная в «Работать за точку») — «ждут приёмки» и «на сборку».
 */
export async function getBadges(ctx: Ctx): Promise<Result<Badges>> {
  const me = ctx.actor.userId;
  const isAdmin = ctx.actor.role === 'admin';
  const loc = ctx.actingLocationId;
  const { rows } = await getDb().execute<Record<string, number>>(sql`SELECT
    (SELECT count(*)::int FROM notifications WHERE user_id = ${me} AND read_at IS NULL) AS notifications,
    ${isAdmin ? sql`(SELECT count(*)::int FROM alerts WHERE status IN ('open', 'waiting_explanation'))` : NONE} AS open_alerts,
    ${isAdmin ? sql`(SELECT count(*)::int FROM suggestions WHERE status = 'new')` : NONE} AS new_suggestions,
    ${ctx.actor.role === 'purchaser'
      ? sql`(SELECT count(*)::int FROM purchase_tasks WHERE ${purchaserTaskSql(sql`${me}::uuid`)})` : NONE} AS tasks,
    ${isAdmin ? NONE : sql`(SELECT count(*)::int FROM alerts WHERE status = 'waiting_explanation' AND responsible_user_id = ${me})`} AS explanations,
    ${loc ? sql`(SELECT count(*)::int FROM ${documents} WHERE ${awaitingReceiptWhere(loc)})` : NONE} AS awaiting_receipt,
    ${loc ? sql`(SELECT count(DISTINCT r.id)::int FROM requests r JOIN request_lines rl ON rl.request_id = r.id
      WHERE rl.source_location_id = ${loc} AND r.status IN ('submitted', 'in_progress') AND rl.shipped_qty < rl.qty)` : NONE} AS to_pick`);
  const r = rows[0] ?? {};
  return ok({ notifications: Number(r.notifications ?? 0), openAlerts: Number(r.open_alerts ?? 0), tasks: Number(r.tasks ?? 0),
    explanations: Number(r.explanations ?? 0), awaitingReceipt: Number(r.awaiting_receipt ?? 0), toPick: Number(r.to_pick ?? 0),
    newSuggestions: Number(r.new_suggestions ?? 0) });
}
