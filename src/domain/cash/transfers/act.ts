// Данные акта передачи для печати и карточки: приём (сдача в главную кассу), снятие кассы, пересчёт и выдача из главной кассы.
import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { cashTransfers, employees, locations, moneyDocs, users } from '@/db/schema';
import { err, ok, withTx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import type { MoneyDocStatus, MoneyDocType } from '@/domain/money';

const ACT_TYPES: readonly MoneyDocType[] = ['cash_pickup', 'cash_handover', 'main_cash_recount', 'main_cash_issue', 'manager_expense'];
const UUID = /^[0-9a-f-]{36}$/i;

export type TransferAct = {
  docId: Id; number: number; type: MoneyDocType; status: MoneyDocStatus; amount: Money; flow: string | null; reason: string | null;
  /** Зарплатный аванс (M-102): сотрудник и расчётный месяц — для строки подписи на печатной форме. */
  employeeName: string | null; payrollMonth: string | null;
  createdAt: Date; confirmedAt: Date | null; authorName: string; counterpartName: string | null; locationName: string | null;
  countedBySender: Money | null; countedByReceiver: Money | null;
  /** Снятие кассы: оставлено на размен; `amount` — снятое («насчитано − размен»). */
  leftForChange: Money | null;
  /** Книга и разница — только отправителю и сети; подтверждающий точки до подтверждения их не видит (слепота). */
  expectedBook: Money | null; diff: Money | null; shortageAmount: Money | null;
  period: { from: string | null; to: string | null } | null; perLocation: { name: string; amount: Money }[];
};

type PerLocation = { from: string | null; to: string | null; locations: { name: string; amount: number }[] };

/** Акт для печати: учредитель и гл. бухгалтер — любой; автор — свой; управляющий — снятия у своей точки. */
export async function getTransferAct(ctx: Ctx, input: { docId: string }): Promise<Result<TransferAct>> {
  if (!UUID.test(input.docId)) return err('NOT_FOUND', 'money.err.docNotFound');
  return withTx(async (tx) => {
    const author = alias(users, 'author');
    const other = alias(users, 'counterpart');
    const [row] = await tx.select({ doc: moneyDocs, t: cashTransfers, authorName: author.fullName, otherName: other.fullName, locationName: locations.name, employeeName: employees.fullName }).from(moneyDocs)
      .leftJoin(cashTransfers, eq(cashTransfers.moneyDocId, moneyDocs.id)).innerJoin(author, eq(author.id, moneyDocs.authorUserId))
      .leftJoin(other, eq(other.id, moneyDocs.counterpartyUserId)).leftJoin(locations, eq(locations.id, moneyDocs.locationId))
      .leftJoin(employees, eq(employees.id, moneyDocs.employeeId))
      .where(and(eq(moneyDocs.id, input.docId)));
    if (!row || !ACT_TYPES.includes(row.doc.type)) return err('NOT_FOUND', 'money.err.docNotFound');
    const { doc, t } = row;
    const network = ctx.actor.role === 'admin' || ctx.actor.role === 'chief_accountant';
    const isAuthor = doc.authorUserId === ctx.actor.userId;
    const isPointConfirmer = ctx.actor.role === 'point_manager' && doc.type === 'cash_pickup' && !!doc.locationId && doc.locationId === ctx.actingLocationId;
    if (!network && !isAuthor && !isPointConfirmer) return err('FORBIDDEN');
    const sees = network || isAuthor;
    const per = (t?.perLocation ?? null) as PerLocation | null;
    return ok<TransferAct>({
      docId: doc.id, number: doc.number, type: doc.type, status: doc.status, amount: doc.amount, flow: doc.flow, reason: doc.reason,
      employeeName: row.employeeName, payrollMonth: doc.payrollMonth,
      createdAt: doc.createdAt, confirmedAt: doc.confirmedAt, authorName: row.authorName, counterpartName: row.otherName, locationName: row.locationName,
      countedBySender: t?.countedBySender ?? null, countedByReceiver: t?.countedByReceiver ?? null, leftForChange: t?.leftForChange ?? null,
      expectedBook: sees ? t?.expectedBook ?? null : null, diff: sees ? t?.diff ?? null : null, shortageAmount: sees ? t?.shortageAmount ?? null : null,
      period: per ? { from: per.from, to: per.to } : null, perLocation: per?.locations ?? [],
    });
  });
}
