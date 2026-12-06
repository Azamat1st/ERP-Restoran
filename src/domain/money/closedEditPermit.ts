// Общая часть проверки разрешения на правку закрытого периода: утверждено, тот же период, тот же документ.
// Лёгкий файл (только схема, `approvals`, `ledger/failure`, `platform`): его зовёт и ledger (`ledger/stockMonth.ts`),
// которому индекс money недоступен — через alerts → reports он замкнул бы цикл на ledger.
import { and, eq } from 'drizzle-orm';
import { approvals } from '@/db/schema';
import { fail } from '@/domain/ledger/failure';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { approvalState } from './approvals';

/** Данные просьбы о правке закрытого периода (строка `approvals` вида `request`). */
export type ClosedEditData = { kind: string; scopeKey: string; periodKey: string; periodId: string; reason: string;
  documentId?: Id | null; locationId?: Id | null };

export async function closedEditRequestData(tx: Tx, requestId: Id): Promise<ClosedEditData | null> {
  const [request] = await tx.select({ data: approvals.data }).from(approvals)
    .where(and(eq(approvals.subject, 'closed_period_edit'), eq(approvals.subjectId, requestId), eq(approvals.kind, 'request')));
  return (request?.data as ClosedEditData | null) ?? null;
}

/**
 * Разрешение годится: утверждено (иначе CONFLICT `money.err.closedEditNotApproved`), выдано на тот же вид и период
 * (`money.err.closedEditOtherPeriod`) и, если ждём документ, — на тот же документ (`money.err.closedEditOtherDocument`).
 */
export async function checkClosedEditPermit(tx: Tx, requestId: Id,
  expect: { kind?: string; scopeKey: string; periodKey: string; documentId?: Id }): Promise<ClosedEditData> {
  const state = (await approvalState(tx, 'closed_period_edit', [requestId])).get(requestId);
  if (!state?.complete) fail('CONFLICT', 'money.err.closedEditNotApproved');
  const data = await closedEditRequestData(tx, requestId);
  if (!data || (expect.kind !== undefined && data.kind !== expect.kind) || data.scopeKey !== expect.scopeKey || data.periodKey !== expect.periodKey) {
    fail('CONFLICT', 'money.err.closedEditOtherPeriod');
  }
  if (expect.documentId !== undefined && data.documentId !== expect.documentId) fail('CONFLICT', 'money.err.closedEditOtherDocument');
  return data;
}
