// «Автор заявки — строка отгружена или куплена» (§11): уведомление о покупке. Внутренняя: purchasing зовёт её в своей транзакции
// после раскладки закупки по задачам (D05) — только из создания и исправления, повтор закупки сюда не доходит.
import { sql } from 'drizzle-orm';
import { notify } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';

/**
 * taskIds — задачи, которым эта закупка добавила купленного. Уведомляется автор каждой затронутой заявки, один раз на заявку;
 * задачи недостачи (origin shortage, «куда» = источник) и отменённые задачи не в счёт, закончившиеся заявки — тоже.
 */
export async function notifyRequestPurchased(tx: Tx, ctx: Ctx, args: { taskIds: Id[]; documentId: Id; documentNumber: number }): Promise<void> {
  if (args.taskIds.length === 0) return;
  const res = await tx.execute(sql`SELECT DISTINCT r.id::text AS id, r.number, r.author_user_id::text AS author
    FROM purchase_tasks t JOIN request_lines rl ON rl.id = t.request_line_id JOIN requests r ON r.id = rl.request_id
    WHERE t.id IN (${sql.join(args.taskIds.map((id) => sql`${id}::uuid`), sql`, `)}) AND t.origin = 'request' AND t.status <> 'cancelled'
      AND r.status NOT IN ('closed', 'cancelled')
    ORDER BY r.number`);
  for (const r of res.rows as { id: string; number: number; author: string }[]) {
    await notify(tx, { to: { userIds: [r.author] }, kind: 'request_progress', at: ctx.now,
      payload: { requestId: r.id, number: Number(r.number), documentId: args.documentId, documentNumber: args.documentNumber, progress: 'purchased' } });
  }
}
