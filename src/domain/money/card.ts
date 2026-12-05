// Каркас карточки денежного документа `/money/doc/[id]` (таск 06): шапка из `money_docs`. Строки, события и печать допишут
// таски-владельцы видов документов. Видят учредитель и гл. бухгалтер; остальные — после того, как их таски добавят свои правила.
import { eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { moneyDocs } from '@/db/schema';
import { err, ok } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Money, Result } from '@/domain/platform/types';
import { moneyScope } from './scope';
import type { MoneyDocStatus, MoneyDocType } from './types';

export type MoneyDocCard = {
  id: Id; type: MoneyDocType; number: number; status: MoneyDocStatus; amount: Money; businessDate: LocalDate | null; currentRevision: number;
};

export async function getMoneyDocCard(ctx: Ctx, input: { id: Id }): Promise<Result<MoneyDocCard>> {
  const scope = moneyScope(ctx.actor);
  if (!scope || !('all' in scope)) return err('FORBIDDEN');
  if (!/^[0-9a-f-]{36}$/i.test(input.id)) return err('NOT_FOUND');
  const [row] = await getDb().select({
    id: moneyDocs.id, type: moneyDocs.type, number: moneyDocs.number, status: moneyDocs.status, amount: moneyDocs.amount,
    businessDate: moneyDocs.businessDate, currentRevision: moneyDocs.currentRevision,
  }).from(moneyDocs).where(eq(moneyDocs.id, input.id));
  return row ? ok(row) : err('NOT_FOUND');
}
