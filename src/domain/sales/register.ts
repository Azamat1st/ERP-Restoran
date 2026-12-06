// Регистрация модуля `sales` при старте (вызывает initDomain()): источник задач «Внести приёмку покупателя» (решение 21 части A2B).
import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { can } from '@/domain/identity/permissions';
import type { Ctx } from '@/domain/platform/types';
import { isoAt, registerTaskSource, type TaskRow } from '@/domain/reports/tasks';

export const AWAIT_ACCEPTANCE_SOURCE = 'sales.await_acceptance';

/** Отгрузки покупателю «в пути» своей точки-источника: приёмку покупателя ещё не внесли. */
async function awaitingAcceptance(ctx: Ctx): Promise<TaskRow[]> {
  const at = ctx.actingLocationId;
  if (!at || !can(ctx.actor, 'sale.accept', { locationId: at })) return [];
  const { rows } = await getDb().execute<{ id: string; number: number; created_at: Date | string; customer: string }>(sql`
    SELECT d.id::text, d.number, d.created_at, c.name AS customer FROM documents d JOIN customers c ON c.id = d.customer_id
    WHERE d.type = 'sale' AND d.status = 'in_transit' AND d.location_id = ${at}::uuid ORDER BY d.created_at DESC`);
  return rows.map((r) => ({ id: `sale:${r.id}`, titleKey: 'sales.task.accept', titleValues: { number: Number(r.number), customer: r.customer },
    href: `/l/sale/${r.id}/accept`, at: isoAt(r.created_at) }));
}

export function register(): void {
  // `count` выводится из `list` — одно условие (правило реестра задач).
  registerTaskSource({ id: AWAIT_ACCEPTANCE_SOURCE, workspaces: ['location'], group: 'do', list: awaitingAcceptance,
    count: async (ctx) => (await awaitingAcceptance(ctx)).length });
}
