import { describe, expect, it } from 'vitest';
import { commissionOf } from '@/domain/money';
import { closingDiff, computeGaps, expectedClosing } from './formula';
import { reportDeadline } from './dates';

// Контрольный пример собран по формуле ТЗ:87 (регламента менеджера нет — пометка в M.7): все суммы в копейках, разобраны вручную.
// принято 10 000 + наличные 50 000 − наличный возврат 1 500 − расход из кассы 2 000 − аванс 3 000 − инкассация 30 000 + от учредителя 5 000
// = 28 500 ₽.
const OPENED = 1_000_000;
const LINES = [
  { kind: 'revenue_cash' as const, amount: 5_000_000 },
  { kind: 'revenue_card' as const, amount: 10_000_000 },
  { kind: 'revenue_delivery' as const, amount: 2_000_000 },
  { kind: 'refund' as const, amount: 150_000, method: 'cash' },
  { kind: 'refund' as const, amount: 400_000, method: 'card' },
  { kind: 'discount' as const, amount: 99_000 },
  { kind: 'expense' as const, amount: 200_000, paidBy: 'cash' },
  { kind: 'expense' as const, amount: 700_000, paidBy: 'debt' },
  { kind: 'advance' as const, amount: 300_000 },
  { kind: 'cash_move' as const, amount: 3_000_000, moveKind: 'encashment' as const },
  { kind: 'cash_move' as const, amount: 500_000, moveKind: 'from_founder' as const },
];

describe('формула кассы смены (M.3.5)', () => {
  it('ожидаемый остаток: карта, доставка, скидка и расход «в долг» кассу не двигают', () => {
    expect(expectedClosing(OPENED, LINES)).toBe(2_850_000);
  });

  it('разница = пересчёт − ожидаемая: излишек плюс, недостача минус', () => {
    expect(closingDiff(2_870_000, 2_850_000)).toBe(20_000);
    expect(closingDiff(2_830_000, 2_850_000)).toBe(-20_000);
  });

  it('комиссия = round(брутто × % / 100) в копейках, один раз на строку', () => {
    expect(commissionOf(10_000_000, 1.5)).toBe(150_000);
    expect(commissionOf(2_000_000, 20)).toBe(400_000);
    expect(commissionOf(33_333, 1.5)).toBe(500);
  });
});

describe('«Что осталось заполнить»', () => {
  const base = { registers: [{ id: 'k1' }, { id: 'k2' }], terminals: [{ id: 't1' }], aggregators: [{ id: 'a1' }], lines: [], openedCount: 100, closingCount: null,
    signed: false, timesheet: 'empty' as const, pendingShifts: ['night' as const] };

  it('пустая форма ведёт к каждому полю: Z обеих ККТ, терминал, агрегатор, пересчёт, второй, табель, соседняя смена', () => {
    expect(computeGaps(base).map((g) => g.key)).toEqual(['z:k1', 'z:k2', 'card:t1', 'delivery:a1', 'closing', 'signer', 'timesheet', 'shift:night']);
  });

  it('заполненное уходит из списка; Z без фото остаётся пробелом', () => {
    const lines = [{ kind: 'revenue_cash', registerId: 'k1', photoFileId: 'p' }, { kind: 'revenue_cash', registerId: 'k2', photoFileId: null },
      { kind: 'revenue_card', terminalId: 't1' }, { kind: 'revenue_delivery', aggregatorId: 'a1' }];
    const gaps = computeGaps({ ...base, lines, closingCount: 5, signed: true, timesheet: 'filled', pendingShifts: [] });
    expect(gaps.map((g) => g.key)).toEqual(['z:k2']);
  });
});

describe('срок сдачи отчёта', () => {
  it('за 4 декабря срок — 10:00 5 декабря по Москве (07:00 UTC)', () => {
    expect(reportDeadline('2026-12-04', 'Europe/Moscow', 600).toISOString()).toBe('2026-12-05T07:00:00.000Z');
  });
});
