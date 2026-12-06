// Регистрация модуля `alerts` при старте: фоновая проверка `alerts.escalate` (час, M.3.10).
// Виды тревог регистрируют владельцы причин в своих register.ts. Вызывается один раз из initDomain().
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { alerts, notifications } from '@/db/schema';
import { registerJob, withTx } from '@/domain/platform';
import type { Ctx } from '@/domain/platform/types';
import { isoAt, registerTaskSource, type TaskRow } from '@/domain/reports/tasks';
import { ALERT_TYPES } from './types';
import { canResolveAlert, visibleAlertsCondition } from './audience';
import { escalateAlerts } from './handover';
import { hrefFor, inNetworkWorkspace } from './notifications';

const MS_PER_HOUR = 3_600_000;

/** Адрес тревоги в строке «Задач»: экран тревог `/a/alerts` — только в сети; в чужом пространстве (админ «за точку» или «за закупщика»)
 * строка остаётся в «Задачах», чтобы переход не сбросил выбранное место. */
const alertHref = (ctx: Ctx) => (ctx.actor.role === 'admin' && inNetworkWorkspace(ctx) ? '/a/alerts' : '/tasks?source=alerts.open');

/** Открытые тревоги, которые человек видит: отбор — SQL-условие `visibleAlertsCondition`, а не фильтр в памяти. Решает кнопками — `decide`, иначе `info`. */
async function openAlertRows(ctx: Ctx): Promise<TaskRow[]> {
  const visible = visibleAlertsCondition(ctx.actor);
  if (visible === 'none') return [];
  const rows = await getDb().select().from(alerts)
    .where(and(inArray(alerts.status, ['open', 'waiting_explanation']), visible ?? undefined)).orderBy(desc(alerts.createdAt));
  return rows.map((a) => ({
    id: `alert:${a.id}`, titleKey: `alerts.type.${a.type}`, at: isoAt(a.createdAt), alertId: a.id, href: alertHref(ctx),
    group: canResolveAlert(ctx.actor, { type: a.type, locationId: a.locationId, data: a.data }) ? 'decide' : 'info',
  }));
}

/** Вид тревоги и вопрос из данных уведомления (как на прежнем экране «Уведомления»). */
function notificationDetail(payload: Record<string, unknown>): TaskRow['detail'] {
  const type = typeof payload.type === 'string' && (ALERT_TYPES as readonly string[]).includes(payload.type) ? `alerts.type.${payload.type}` : undefined;
  const text = typeof payload.question === 'string' && payload.question ? payload.question : undefined;
  return type || text ? { typeKey: type, text } : undefined;
}

async function unreadNotificationRows(ctx: Ctx): Promise<TaskRow[]> {
  const rows = await getDb().select().from(notifications)
    .where(and(eq(notifications.userId, ctx.actor.userId), isNull(notifications.readAt))).orderBy(desc(notifications.createdAt));
  return rows.map((n) => ({ id: `notification:${n.id}`, titleKey: `alerts.notification.kind.${n.kind}`, at: isoAt(n.createdAt),
    href: hrefFor(ctx, n.kind, n.payload) ?? '/tasks?source=notifications.unread', detail: notificationDetail(n.payload) }));
}

const EVERY_WORKSPACE = ['network', 'location', 'purchasing', 'accounting', 'ip_bank', 'cash'] as const;

export function register(): void {
  // Источники «Задач» (С6): тревоги и уведомления. Список и счёт — один запрос.
  registerTaskSource({ id: 'alerts.open', workspaces: EVERY_WORKSPACE, group: 'decide', perRowGroup: true, list: openAlertRows, count: async (ctx) => (await openAlertRows(ctx)).length });
  registerTaskSource({ id: 'notifications.unread', workspaces: EVERY_WORKSPACE, group: 'info', list: unreadNotificationRows,
    count: async (ctx) => (await unreadNotificationRows(ctx)).length });
  registerJob('alerts.escalate', MS_PER_HOUR, (sys) => withTx((tx) => escalateAlerts(tx, sys)));
}
