import { describe, expect, it } from 'vitest';
import type { DocumentView } from '@/domain/ledger/types';
import { actRows, showsAct } from './act';

type Line = DocumentView['lines'][number];
const line = (over: Partial<Line>): Line =>
  ({ id: 'l1', productId: 'p1', productName: 'Гречка', unit: 'kg', qty: 2, pricePerUnit: 11_000, ...over }) as Line;

describe('«Акт закупки»: сумма только из видимых цен', () => {
  it('все цены видны — итог равен сумме строк', () => {
    const { rows, total } = actRows([line({}), line({ id: 'l2', qty: 1.5, pricePerUnit: 2_000 })]);
    expect(rows.map((r) => r.sum)).toEqual([22_000, 3_000]);
    expect(total).toBe(25_000);
  });

  it('хоть одна цена или количество скрыты — итога нет (не «0»)', () => {
    expect(actRows([line({}), line({ id: 'l2', pricePerUnit: null })]).total).toBeNull();
    expect(actRows([line({ qty: null })]).total).toBeNull();
    expect(actRows([line({ pricePerUnit: null })]).rows[0].sum).toBeNull();
  });

  it('акт показывается только тому, кто видит цены, и не в слепом виде', () => {
    const doc = { type: 'purchase', noReceipt: true, blind: false } as DocumentView;
    expect(showsAct(doc, { seesMoney: true })).toBe(true);
    expect(showsAct(doc, { seesMoney: false })).toBe(false);
    expect(showsAct({ ...doc, blind: true }, { seesMoney: true })).toBe(false);
    expect(showsAct({ ...doc, noReceipt: false }, { seesMoney: true })).toBe(false);
  });
});
