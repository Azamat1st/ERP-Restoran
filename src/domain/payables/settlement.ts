// Оплата закупки (M-41): «Подотчёт» списывает сумму с подотчёта закупщика движением `goods_payment`; «Долг» денег не двигает —
// заводит долг поставщику (способ NULL у старых закупок долга не заводит). Источник движений — документ закупки, ревизия — номер версии.
import { eq } from 'drizzle-orm';
import { documents } from '@/db/schema';
import { businessDateOf, postMoneyMovements, reverseMoneyMovements } from '@/domain/money';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, Money } from '@/domain/platform/types';
import { advancePlace } from './advances/balance';
import { linkPurchaseToAdvance } from './advances/links';
import { recordPurchaseDebt, reversePurchaseDebt } from './debts/internal';

export type PurchaseSettlement = { documentId: Id; revision: number; supplierId: Id; legalEntityId: Id | null; method: 'advance' | 'debt' | null; amount: Money; locationId: Id };

/**
 * Записать оплату версии закупки. Сумма 0 и «Долг» — без движений. Авансовый остаток может уйти в минус: это «компания должна закупщику».
 * «Подотчёт» привязывает закупку к выдаче (решение 6 части C); исправление оставляет первую связь.
 */
export async function recordPurchaseSettlement(tx: Tx, ctx: Ctx, s: PurchaseSettlement): Promise<void> {
  if (s.method === 'debt') await recordPurchaseDebt(tx, ctx, s);
  if (s.method !== 'advance') return;
  await linkPurchaseToAdvance(tx, s.documentId, ctx.now);
  if (s.amount <= 0) return;
  const [doc] = await tx.select({ author: documents.authorUserId }).from(documents).where(eq(documents.id, s.documentId));
  const placeId = await advancePlace(tx, doc.author, ctx.now);
  await postMoneyMovements(tx, ctx, { source: { kind: 'doc', id: s.documentId }, revision: s.revision, allowOverdraft: true,
    lines: [{ placeId, amountDelta: -s.amount, flow: 'goods_payment', locationId: s.locationId, legalEntityId: s.legalEntityId, supplierId: s.supplierId,
      businessDate: await businessDateOf(tx, ctx.now) }] });
}

/** Откатить оплату прошлой версии (исправление и отмена закупки): обратные движения; движений не было — ничего не пишет. */
export async function reversePurchaseSettlement(tx: Tx, ctx: Ctx, args: { documentId: Id; revision: number }): Promise<void> {
  await reversePurchaseDebt(tx, ctx, args);
  await reverseMoneyMovements(tx, ctx, { source: { kind: 'doc', id: args.documentId }, revision: args.revision });
}
