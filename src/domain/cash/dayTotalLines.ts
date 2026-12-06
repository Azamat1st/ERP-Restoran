// Итог дня (R17): две суммы → строки смены. Одно правило и для сдачи (`submitDayTotal`), и для правки (`reviseDayTotal`).
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { cardTerminals } from '@/db/schema';
import { err, ok, type Tx } from '@/domain/platform';
import type { Id, Money, Result } from '@/domain/platform/types';
import type { ShiftLineInput } from './types';

const uuid = z.uuid('errors.field.invalid');
const kopecks = z.number().int('errors.field.invalid').min(0, 'errors.field.invalid').max(100_000_000_000, 'errors.field.invalid');
const MAX_TERMINALS = 20;

/** Суммы итога: наличные, карта одной суммой или по терминалам — когда у точки их несколько (форма показывает поле на каждый). */
export const dayTotalAmounts = {
  cash: kopecks, card: kopecks.nullish(),
  cardByTerminal: z.array(z.object({ terminalId: uuid, amount: kopecks })).max(MAX_TERMINALS).nullish(),
};
export type DayTotalAmounts = { cash: Money; card?: Money | null; cardByTerminal?: { terminalId: Id; amount: Money }[] | null };

const fieldError = (field: string, key: string) => err('VALIDATION', 'errors.validation', { fields: { [field]: key } });

/** Строки итога: наличные — выручка без ККТ, карта — на единственный действующий терминал точки (или по терминалам, если их несколько). Ошибки — в поле `card`. */
export async function dayTotalLines(tx: Tx, locationId: Id, s: DayTotalAmounts): Promise<Result<ShiftLineInput[]>> {
  const cash: ShiftLineInput[] = s.cash > 0 ? [{ kind: 'revenue_cash', amount: s.cash }] : [];
  if (s.cardByTerminal?.length) {
    return ok([...cash, ...s.cardByTerminal.filter((c) => c.amount > 0).map((c): ShiftLineInput => ({ kind: 'revenue_card', terminalId: c.terminalId, amount: c.amount }))]);
  }
  const card = s.card ?? 0;
  if (card === 0) return ok(cash);
  const terminals = await tx.select({ id: cardTerminals.id }).from(cardTerminals).where(and(eq(cardTerminals.locationId, locationId), eq(cardTerminals.isActive, true)));
  if (terminals.length === 0) return fieldError('card', 'cash.dayTotal.err.noTerminal');
  if (terminals.length > 1) return fieldError('card', 'cash.dayTotal.err.byTerminal');
  return ok([...cash, { kind: 'revenue_card', terminalId: terminals[0].id, amount: card }]);
}
