// Формулы кассы смены (M.3.5) и «Что осталось заполнить». Чистые функции: числа ТЗ проверяются тестом без базы.
import type { Money } from '@/domain/platform/types';
import { CASH_MOVE_DIRECTION, type ShiftGap, type ShiftKind, type ShiftLineInput } from './types';

type CashLine = Pick<ShiftLineInput, 'kind' | 'amount'> & { method?: string; paidBy?: string; moveKind?: keyof typeof CASH_MOVE_DIRECTION };

/** Влияние строки на наличные кассы смены: + внесение, − выдача, 0 — наличных не касается (карта, доставка, скидка, расход «в долг»). */
export function cashEffect(line: CashLine): Money {
  switch (line.kind) {
    case 'revenue_cash': return line.amount;
    case 'refund': return line.method === 'cash' ? -line.amount : 0;
    case 'expense': return line.paidBy === 'cash' ? -line.amount : 0;
    case 'advance': return -line.amount;
    case 'cash_move': return line.moveKind && CASH_MOVE_DIRECTION[line.moveKind] === 'out' ? -line.amount : line.amount;
    default: return 0;
  }
}

/**
 * Ожидаемый остаток смены = принято при открытии + Σ наличной выручки − Σ наличных возвратов − Σ расходов «касса» − Σ авансов
 * − Σ выдач + Σ внесений. Разница = пересчёт − ожидаемая. Снятие менеджером кассы в эту смену (`pickedUp`) — тоже выдача, но
 * строкой смены не бывает: это отдельный документ.
 */
export function expectedClosing(openedCount: Money, lines: readonly CashLine[], pickedUp: Money = 0): Money {
  return lines.reduce((sum, line) => sum + cashEffect(line), openedCount) - pickedUp;
}

export const closingDiff = (closingCount: Money, expected: Money): Money => closingCount - expected;

export type GapInput = {
  registers: readonly { id: string }[];
  terminals: readonly { id: string }[];
  aggregators: readonly { id: string }[];
  lines: readonly { kind: string; registerId?: string | null; terminalId?: string | null; aggregatorId?: string | null; photoFileId?: string | null }[];
  openedCount: Money | null;
  closingCount: Money | null;
  signed: boolean;
  timesheet: 'not_required' | 'empty' | 'partial' | 'filled' | 'unknown';
  /** Другие смены дня, которые ещё не сданы. */
  pendingShifts: readonly ShiftKind[];
};

/** Что ещё не внесено в смену: счёт открытия, выручка и Z по каждой ККТ, терминалу и агрегатору, пересчёт, второй, табель, соседние смены. */
export function computeGaps(input: GapInput): ShiftGap[] {
  const gaps: ShiftGap[] = [];
  if (input.openedCount === null) gaps.push({ key: 'opened', field: 'opened' });
  for (const r of input.registers) {
    const line = input.lines.find((l) => l.kind === 'revenue_cash' && l.registerId === r.id);
    if (!line || !line.photoFileId) gaps.push({ key: `z:${r.id}`, field: 'z', ref: r.id });
  }
  for (const t of input.terminals) {
    if (!input.lines.some((l) => l.kind === 'revenue_card' && l.terminalId === t.id)) gaps.push({ key: `card:${t.id}`, field: 'card', ref: t.id });
  }
  for (const a of input.aggregators) {
    if (!input.lines.some((l) => l.kind === 'revenue_delivery' && l.aggregatorId === a.id)) gaps.push({ key: `delivery:${a.id}`, field: 'delivery', ref: a.id });
  }
  if (input.closingCount === null) gaps.push({ key: 'closing', field: 'closing' });
  if (!input.signed) gaps.push({ key: 'signer', field: 'signer' });
  if (input.timesheet === 'empty' || input.timesheet === 'partial') gaps.push({ key: 'timesheet', field: 'timesheet' });
  for (const kind of input.pendingShifts) gaps.push({ key: `shift:${kind}`, field: 'shift', ref: kind });
  return gaps;
}
