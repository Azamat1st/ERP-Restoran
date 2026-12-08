// Передача и эскалация тревог (M-3, M-95): открытые тревоги ушедшего, просрочка → учредителям.
import { and, eq, inArray, lte, notExists, sql } from 'drizzle-orm';
import { alertEvents, alerts } from '@/db/schema';
import { getSettings } from '@/domain/catalog/settings';
import type { Tx } from '@/domain/platform';
import type { Id, SysCtx } from '@/domain/platform/types';
import { notify } from './notifications';
import { alertPolicyOf } from './registry';

const ACTIVE = ['open', 'waiting_explanation'] as const;
const MS_PER_HOUR = 3_600_000;
/** Пространство advisory-блокировок прохода фоновой задачи (второй ключ — hashtext имени): два процесса сервера идут по очереди. */
const JOB_PASS_LOCK_NAMESPACE = 7009;

/** «Отключить и передать»: открытые тревоги, где ушедший ответственный, переходят выбранному человеку. */
export async function reassignOpenAlerts(tx: Tx, args: { fromUserId: Id; toUserId: Id }): Promise<void> {
  await tx.update(alerts).set({ responsibleUserId: args.toUserId })
    .where(and(eq(alerts.responsibleUserId, args.fromUserId), inArray(alerts.status, [...ACTIVE])));
}

/**
 * Эскалация (задача `alerts.escalate`): открытая дольше `alertEscalationHours` тревога, которой нет у учредителей по audience,
 * уходит им — уведомление и событие `escalated` (повтор безопасен: событие пишется один раз). Возвращает число эскалаций.
 * Второй одновременный проход (другой процесс сервера) ждёт первого и видит его события — иначе эскалирует ту же тревогу ещё раз.
 */
export async function escalateAlerts(tx: Tx, sys: SysCtx): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(${JOB_PASS_LOCK_NAMESPACE}, hashtext('alerts.escalate'))`);
  const hours = (await getSettings()).thresholds.alertEscalationHours;
  const before = new Date(sys.now.getTime() - hours * MS_PER_HOUR);
  const rows = await tx.select({ id: alerts.id, type: alerts.type }).from(alerts).where(and(
    inArray(alerts.status, [...ACTIVE]), lte(alerts.createdAt, before),
    notExists(tx.select({ one: sql`1` }).from(alertEvents).where(and(eq(alertEvents.alertId, alerts.id), eq(alertEvents.kind, 'escalated')))),
  ));
  let escalated = 0;
  for (const row of rows) {
    if (alertPolicyOf(row.type).audience.includes('admin')) continue; // учредители и так получали её с самого начала
    await tx.insert(alertEvents).values({ alertId: row.id, at: sys.now, actorUserId: null, kind: 'escalated', text: null });
    await notify(tx, { to: { roles: ['admin'] }, kind: 'alert_escalated', payload: { alertId: row.id, type: row.type }, at: sys.now });
    escalated += 1;
  }
  return escalated;
}
