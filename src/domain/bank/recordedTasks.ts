// Источник «Задач» `bank.recorded_reversed`: строка «Исключено · Уже учтён в ERP», чьё движение потом обратили (документ отменили или исправили).
// Деньги выписки иначе пропадают молча: строка исключена, а записи в ERP больше нет. Задача ведёт на вкладку «Исключено», где у строки «Вернуть к разбору».
import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import type { Ctx, Id } from '@/domain/platform/types';
import { isoAt, type TaskRow } from '@/domain/reports/tasks';
import { bankScopeIds, canWorkBank } from './access';
import { RECORDED_REVERSED_SOURCE } from './recorded';

type Row = { line_id: string; legal_entity_id: Id; date: string; payee: string | null; reversed_at: Date | string };

/** Строки своих ИП, у которых последнее решение — «Уже учтён в ERP», а совпавшее движение обращено. Одно условие: `count` = длине `list`. */
export async function recordedReversedRows(ctx: Ctx): Promise<TaskRow[]> {
  if (!canWorkBank(ctx.actor)) return [];
  const scope = bankScopeIds(ctx.actor);
  if (scope && scope.length === 0) return [];
  const inScope = scope ? sql`and rr_l.legal_entity_id in (${sql.join(scope.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
  const { rows } = await getDb().execute(sql`
    select rr_l.id::text as line_id, rr_l.legal_entity_id, rr_l.date::text as date, rr_l.counterparty_name as payee, rr_r.at as reversed_at
    from bank_lines rr_l
    join bank_line_decisions rr_d on rr_d.id = (select max(rr_d2.id) from bank_line_decisions rr_d2 where rr_d2.line_id = rr_l.id)
    cross join lateral (select max(rr_m.at) as at from money_movements rr_m where rr_m.reverses_id = (rr_d.links->>'recordedMovementId')::bigint) rr_r
    where rr_d.status = 'excluded' and rr_d.note = 'alreadyInErp' and rr_r.at is not null ${inScope}
    order by rr_r.at desc, rr_l.id`);
  const href = ctx.actor.role === 'ip_accountant' ? '/ip/accounts?tab=lines&status=excluded' : '/a/money/accounts?tab=lines&status=excluded';
  return (rows as Row[]).filter((r) => canWorkBank(ctx.actor, r.legal_entity_id)).map((r) => ({
    id: `${RECORDED_REVERSED_SOURCE}:${r.line_id}`, titleKey: 'bank.task.recordedReversed', titleValues: { date: r.date, payee: r.payee ?? '—' }, href, at: isoAt(r.reversed_at),
  }));
}
