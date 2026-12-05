// Закрытые периоды (M.3.4): день точки, неделя банка, табель, месяц зарплаты. Закрытый период не принимает записей;
// правка — отдельным путём (разрешение учредителя, `closedEdit.ts`).
import { and, eq } from 'drizzle-orm';
import { closedPeriods } from '@/db/schema';
import { fail } from '@/domain/ledger/failure';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, SysCtx } from '@/domain/platform/types';
import type { MoneyPeriodKind } from './types';

/** Закрыт ли период; возвращает id строки закрытия или null. */
export async function findClosedPeriod(tx: Tx, kind: MoneyPeriodKind, scopeKey: string, periodKey: string): Promise<Id | null> {
  const [row] = await tx.select({ id: closedPeriods.id }).from(closedPeriods)
    .where(and(eq(closedPeriods.kind, kind), eq(closedPeriods.scopeKey, scopeKey), eq(closedPeriods.periodKey, periodKey)));
  return row?.id ?? null;
}

/** Отказ CONFLICT `money.err.periodClosed`, если период закрыт: задним числом писать нельзя, только корректировкой в открытом. */
export async function assertPeriodOpen(tx: Tx, kind: MoneyPeriodKind, scopeKey: string, periodKey: string): Promise<void> {
  const closedId = await findClosedPeriod(tx, kind, scopeKey, periodKey);
  if (closedId) fail('CONFLICT', 'money.err.periodClosed', { kind, scopeKey, periodKey, periodId: closedId });
}

/** Закрывает период; повтор — тот же id, без новой записи. Права проверяет вызывающий (гл. бухгалтер, неделя банка…). */
export async function closePeriod(tx: Tx, ctx: Ctx | SysCtx, args: { kind: MoneyPeriodKind; scopeKey: string; periodKey: string }): Promise<{ id: Id; replayed: boolean }> {
  const [row] = await tx.insert(closedPeriods).values({ kind: args.kind, scopeKey: args.scopeKey, periodKey: args.periodKey, closedAt: ctx.now,
    closedByUserId: 'actor' in ctx ? ctx.actor.userId : null }).onConflictDoNothing().returning({ id: closedPeriods.id });
  if (row) return { id: row.id, replayed: false };
  const existing = await findClosedPeriod(tx, args.kind, args.scopeKey, args.periodKey);
  return { id: existing as Id, replayed: true };
}
