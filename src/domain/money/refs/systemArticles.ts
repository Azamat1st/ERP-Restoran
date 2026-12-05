// Системные статьи (M-6): их сеют миграция 0012 и `ensureSystemArticles` (тесты и e2e чистят базу TRUNCATE).
import { eq } from 'drizzle-orm';
import { expenseArticles, incomeArticles } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { SYSTEM_EXPENSE_ARTICLES, SYSTEM_INCOME_ARTICLES, type SystemArticleCode } from './types';

/** Идемпотентно: вставляет недостающие системные статьи. */
export async function ensureSystemArticles(tx: Tx, now: Date): Promise<void> {
  await tx.insert(expenseArticles).values(SYSTEM_EXPENSE_ARTICLES.map((a) => ({ name: a.name, systemCode: a.code, createdAt: now }))).onConflictDoNothing();
  await tx.insert(incomeArticles).values(SYSTEM_INCOME_ARTICLES.map((a) => ({ name: a.name, systemCode: a.code, isRent: a.isRent, recurrence: a.recurrence, createdAt: now }))).onConflictDoNothing();
}

/** Id системной статьи по коду; для расходов — `expense_articles`, для доходов — `income_articles`. */
export async function systemArticleId(tx: Tx, code: SystemArticleCode): Promise<Id | null> {
  const isIncome = SYSTEM_INCOME_ARTICLES.some((a) => a.code === code);
  if (isIncome) {
    const [row] = await tx.select({ id: incomeArticles.id }).from(incomeArticles).where(eq(incomeArticles.systemCode, code));
    return row?.id ?? null;
  }
  const [row] = await tx.select({ id: expenseArticles.id }).from(expenseArticles).where(eq(expenseArticles.systemCode, code));
  return row?.id ?? null;
}
