import { describe, expect, it } from 'vitest';
import { allocateAmount, type OpenInvoice } from './allocate';

const inv = (entryId: string, remaining: number): OpenInvoice => ({ entryId, supplierId: 's', legalEntityId: null, invoiceNumber: null, businessDate: '2026-12-01', remaining });

describe('распределение суммы заявки по отмеченным накладным', () => {
  it('сумма равна остаткам — каждая накладная целиком', () => {
    expect(allocateAmount([inv('a', 300), inv('b', 200)], 500)).toEqual([{ invoiceEntryId: 'a', amount: 300 }, { invoiceEntryId: 'b', amount: 200 }]);
  });
  it('сумму уменьшили — вторая частично, лишние отпадают', () => {
    expect(allocateAmount([inv('a', 300), inv('b', 200), inv('c', 100)], 400)).toEqual([{ invoiceEntryId: 'a', amount: 300 }, { invoiceEntryId: 'b', amount: 100 }]);
  });
  it('нет отмеченных или нулевая сумма — пусто', () => {
    expect(allocateAmount([], 500)).toEqual([]);
    expect(allocateAmount([inv('a', 300)], 0)).toEqual([]);
  });
});
