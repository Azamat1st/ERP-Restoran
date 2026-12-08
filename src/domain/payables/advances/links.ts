// Связи подотчёта с выдачей (решение 6 части C): закупка, оплата поставщику и возврат помнят, из какой выдачи они.
// Таблица `advance_links` — только вставка; связь ставится в транзакции причины, повтор ничего не пишет.
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { advanceLinks, advances, documents, type AdvanceLinkKind } from '@/db/schema';
import type { Tx } from '@/domain/platform';
import type { Id, Money } from '@/domain/platform/types';
import { advanceBalanceOf } from './balance';

/** Сводка по одной выдаче: выдано, потрачено, возвращено, осталось и сколько закупок к ней привязано. */
export type AdvanceTotals = { issued: Money; spent: Money; returned: Money; remaining: Money; purchases: number };

const EMPTY: AdvanceTotals = { issued: 0, spent: 0, returned: 0, remaining: 0, purchases: 0 };

/** Связь с выдачей; та же причина второй раз — ничего (первая связь остаётся). */
export async function linkAdvance(tx: Tx, a: { advanceId: Id; kind: AdvanceLinkKind; refId: Id; at: Date }): Promise<void> {
  await tx.insert(advanceLinks).values({ advanceId: a.advanceId, kind: a.kind, refId: a.refId, linkedAt: a.at }).onConflictDoNothing();
}

/** Незакрытая выдача закупщика сейчас (у закупщика она одна) или null. */
export async function openAdvanceOf(tx: Tx, userId: Id): Promise<Id | null> {
  const [row] = await tx.select({ id: advances.id }).from(advances)
    .where(and(eq(advances.purchaserUserId, userId), ne(advances.status, 'closed'))).orderBy(desc(advances.issuedAt)).limit(1);
  return row?.id ?? null;
}

/**
 * Выдача, по которой закупщик действует сейчас: незакрытая; если её нет, а на месте «подотчёт» остались деньги (закупку из закрытой
 * выдачи отменили — её сумма вернулась закупщику), — последняя закрытая из полученных: остаток виден и возвращается по ней.
 * Одно правило для карточки «В подотчёте», остатка без сети и возврата.
 */
export async function actingAdvanceOf(tx: Tx, userId: Id): Promise<typeof advances.$inferSelect | null> {
  const [open] = await tx.select().from(advances).where(and(eq(advances.purchaserUserId, userId), ne(advances.status, 'closed'))).orderBy(desc(advances.issuedAt)).limit(1);
  if (open) return open;
  if ((await advanceBalanceOf(tx, userId)) <= 0) return null;
  const [closed] = await tx.select().from(advances).where(and(eq(advances.purchaserUserId, userId), isNotNull(advances.receivedAt))).orderBy(desc(advances.issuedAt)).limit(1);
  return closed ?? null;
}

/**
 * Выдача, открытая у закупщика в момент `at`: выдана не позже и не закрыта к этому моменту. Отклонённая выдача (закрыта без «Получил»)
 * денег не давала и не подходит. Такой нет — открытая сейчас; нет и её — null.
 */
export async function advanceOpenAt(tx: Tx, userId: Id, at: Date): Promise<Id | null> {
  const [row] = await tx.select({ id: advances.id }).from(advances)
    .where(and(eq(advances.purchaserUserId, userId), lte(advances.issuedAt, at), or(isNull(advances.closedAt), gt(advances.closedAt, at)),
      or(ne(advances.status, 'closed'), sql`${advances.receivedAt} IS NOT NULL`)))
    .orderBy(desc(advances.issuedAt), asc(advances.id)).limit(1);
  return row?.id ?? (await openAdvanceOf(tx, userId));
}

/** Закупка из подотчёта: связь с выдачей автора, открытой на телефоне в момент покупки (`clientCreatedAt`, иначе время записи). */
export async function linkPurchaseToAdvance(tx: Tx, documentId: Id, now: Date): Promise<void> {
  const [doc] = await tx.select({ author: documents.authorUserId, clientCreatedAt: documents.clientCreatedAt, createdAt: documents.createdAt })
    .from(documents).where(eq(documents.id, documentId));
  if (!doc) return;
  const advanceId = await advanceOpenAt(tx, doc.author, doc.clientCreatedAt ?? doc.createdAt);
  if (advanceId) await linkAdvance(tx, { advanceId, kind: 'purchase', refId: documentId, at: now });
}

/** Выдача, к которой привязана закупка, или null («Не привязана к выдаче»). */
export async function advanceOfPurchase(tx: Tx, documentId: Id): Promise<{ advanceId: Id; issuedAt: Date } | null> {
  const [row] = await tx.select({ advanceId: advances.id, issuedAt: advances.issuedAt }).from(advanceLinks)
    .innerJoin(advances, eq(advances.id, advanceLinks.advanceId))
    .where(and(eq(advanceLinks.kind, 'purchase'), eq(advanceLinks.refId, documentId)));
  return row ?? null;
}

/** Живая закупка из подотчёта (ревью 11): не отменена и в текущей ревизии оплачена из подотчёта. Одно условие для «N закупок» и фильтра журнала. */
export const livePurchaseSql = (docAlias: string): SQL => sql.raw(`${docAlias}.status <> 'cancelled' AND ${docAlias}.payment_method = 'advance'`);

/** Потрачено из подотчёта по одной причине (закупка, оплата поставщику, возврат): минус чистая сумма движений вида `flow` по месту «подотчёт». Алиасы — `sa_`. */
export const spentFromAdvanceSql = (refIdExpr: SQL, flow: string): SQL => sql`coalesce((SELECT -sum(sa_m.amount_delta) FROM money_movements sa_m
    JOIN money_places sa_p ON sa_p.id = sa_m.place_id AND sa_p.kind = 'advance'
    WHERE sa_m.source_kind = 'doc' AND sa_m.source_id = ${refIdExpr} AND sa_m.flow = ${flow}), 0)`;

/**
 * Сводка по выдаче для `LEFT JOIN LATERAL ${advanceTotalsSql(sql`a.id`)} t ON true`: колонки `issued`, `spent`, `returned`, `purchases`.
 * Выдано — движения в место «подотчёт» по документу выдачи и компенсации; потрачено — минус чистая сумма движений связанных закупок
 * (`goods_payment`) и оплат поставщику (`debt_payment`) по этому месту; возвращено — подтверждённые связанные возвраты. Отмена и правка
 * дают обратные движения, поэтому сумма всегда по последней версии. Алиасы внутри — `al_`: фрагмент встаёт в чужой запрос.
 */
export function advanceTotalsSql(advanceIdExpr: SQL): SQL {
  const linked = (kinds: string, flow: string) => sql`coalesce((SELECT sum(${spentFromAdvanceSql(sql`al_l.ref_id`, flow)}) FROM advance_links al_l
      WHERE al_l.advance_id = ${advanceIdExpr} AND al_l.kind IN (${sql.raw(kinds)})), 0)`;
  return sql`(SELECT
      coalesce((SELECT sum(al_m.amount_delta) FROM advances al_a
        JOIN money_movements al_m ON al_m.source_kind = 'doc' AND al_m.source_id IN (al_a.money_doc_id, al_a.compensation_doc_id) AND al_m.flow = 'advance_issue'
        JOIN money_places al_p ON al_p.id = al_m.place_id AND al_p.kind = 'advance'
        WHERE al_a.id = ${advanceIdExpr}), 0) AS issued,
      ${linked(`'purchase'`, 'goods_payment')} + ${linked(`'supplier_payment'`, 'debt_payment')} AS spent,
      ${linked(`'return'`, 'advance_return')} AS returned,
      (SELECT count(*) FROM advance_links al_l JOIN documents al_d ON al_d.id = al_l.ref_id
        WHERE al_l.advance_id = ${advanceIdExpr} AND al_l.kind = 'purchase' AND ${livePurchaseSql('al_d')})::int AS purchases)`;
}

/** Сводка по выдачам (экран закупщика и гл. бухгалтера): та же формула, что у отчёта `advances`. Нет выдачи — нули. */
export async function advanceTotalsOf(tx: Tx, advanceIds: readonly Id[]): Promise<Map<Id, AdvanceTotals>> {
  const out = new Map<Id, AdvanceTotals>(advanceIds.map((id) => [id, EMPTY]));
  if (advanceIds.length === 0) return out;
  const res = await tx.execute(sql`SELECT a.id::text AS id, t.issued, t.spent, t.returned, t.purchases
    FROM advances a LEFT JOIN LATERAL ${advanceTotalsSql(sql`a.id`)} t ON true
    WHERE a.id IN (${sql.join(advanceIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  for (const t of res.rows as Record<string, unknown>[]) {
    const id = String(t.id);
    const issued = Number(t.issued);
    const spent = Number(t.spent);
    const returned = Number(t.returned);
    out.set(id, { issued, spent, returned, remaining: issued - spent - returned, purchases: Number(t.purchases) });
  }
  return out;
}
