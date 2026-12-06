// Лист без зависимостей от payables: его зовёт отмена оплаченной заявки (payables → bank), а сам банк зовёт payables.
import { desc, eq } from 'drizzle-orm';
import { bankLineDecisions } from '@/db/schema';
import type { Tx } from '@/domain/platform';

/**
 * Отмена оплаченной заявки откатывает долг, но не банк: связь строки снимается — строка снова к разносу.
 * Движения денег по счёту остаются (деньги из банка ушли); новое решение обратит и проведёт их заново.
 */
export async function releaseBankLine(tx: Tx, a: { lineId: string; userId: string | null; at: Date; reason: string }): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a.lineId)) return false; // paidLineId — текст: не uuid, значит строки банка нет
  const [last] = await tx.select().from(bankLineDecisions).where(eq(bankLineDecisions.lineId, a.lineId)).orderBy(desc(bankLineDecisions.id)).limit(1);
  if (!last || last.status !== 'posted') return false;
  await tx.insert(bankLineDecisions).values({ lineId: a.lineId, status: 'to_sort', revision: last.revision, links: { releasedRequest: true }, decidedBy: a.userId, note: a.reason, at: a.at });
  return true;
}
