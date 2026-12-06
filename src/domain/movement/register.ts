// Регистрация модуля `movement` при старте: вид тревоги transfer_without_request («Принято», «Спросить отправителя»).
import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { alertActionLabelKey, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { registerJob, withTx } from '@/domain/platform';
import { isoAt, registerTaskSource } from '@/domain/reports/tasks';
import { runRequestOverdueCheck } from './requestOverdue';

const REQUEST_OVERDUE_CHECK_MS = 15 * 60_000;

const field = (key: string, format: AlertFieldDef['format']): AlertFieldDef => ({ key, labelKey: `movement.alert.field.${key}`, format });

/** Заявки на сборку: у точки-источника есть строки, не отгруженные до конца. Список и счёт — один запрос. */
const pickRows = (loc: string) => sql`SELECT r.id, r.number, r.created_at FROM requests r JOIN request_lines rl ON rl.request_id = r.id
  WHERE rl.source_location_id = ${loc} AND r.status IN ('submitted', 'in_progress') AND rl.shipped_qty < rl.qty
  GROUP BY r.id, r.number, r.created_at`;

function registerPickTask(): void {
  registerTaskSource({
    id: 'movement.pick', workspaces: ['location'], group: 'do',
    list: async (ctx) => {
      if (!ctx.actingLocationId) return [];
      const { rows } = await getDb().execute<{ id: string; number: number; created_at: Date | string }>(sql`${pickRows(ctx.actingLocationId)} ORDER BY r.created_at DESC`);
      return rows.map((r) => ({ id: `pick:${r.id}`, titleKey: 'nav.task.pick', titleValues: { number: r.number }, href: `/l/pick/${r.id}`, at: isoAt(r.created_at) }));
    },
    count: async (ctx) => {
      if (!ctx.actingLocationId) return 0;
      const { rows } = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${pickRows(ctx.actingLocationId)}) p`);
      return rows[0]?.n ?? 0;
    },
  });
}

export function register(): void {
  registerPickTask();
  registerAlertType({ type: 'transfer_without_request',
    actions: [{ id: 'accepted', labelKey: alertActionLabelKey('accepted') }, { id: 'ask', labelKey: alertActionLabelKey('ask'), isAsk: true }],
    fields: [field('from', 'text'), field('to', 'text'), field('lineCount', 'number'), field('reason', 'text')] });
  registerAlertType({ type: 'inventory_shortage', actions: INVENTORY_SHORTAGE_ACTIONS, fields: INVENTORY_SHORTAGE_FIELDS, onAction: onInventoryShortageAction });
  // Просрочка «Нужно к» (R28): ответственный закупщик получает просьбу объяснить сразу (R27.1), без ответственного — кнопкой учредителя.
  registerAlertType({ type: 'request_overdue',
    actions: [{ id: 'accepted', labelKey: alertActionLabelKey('accepted') }, { id: 'ask_purchaser', labelKey: alertActionLabelKey('ask_purchaser'), isAsk: true }],
    fields: [field('number', 'text'), field('location', 'text'), field('neededBy', 'datetime'), field('openLines', 'number'), field('assignee', 'text')] });
  registerJob('movement.requestOverdueCheck', REQUEST_OVERDUE_CHECK_MS, (sys) => withTx((tx) => runRequestOverdueCheck(tx, sys)));
}
// Инвентаризация (исполнитель 10b): тревога inventory_shortage с обработчиком кнопок.
import { INVENTORY_SHORTAGE_ACTIONS, INVENTORY_SHORTAGE_FIELDS, onInventoryShortageAction } from './inventory-alert';
