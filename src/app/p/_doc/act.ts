import type { DocumentView } from '@/domain/ledger/types';
import type { Money } from '@/domain/platform/types';

type ActLine = DocumentView['lines'][number];
export type ActRow = { id: string; name: string; qty: number | null; unit: ActLine['unit']; price: Money | null; sum: Money | null };

/** Акт закупки — только тому, кто видит цены, и не в слепом виде: иначе суммы в нём ложные. */
export const showsAct = (doc: Pick<DocumentView, 'type' | 'noReceipt' | 'blind'>, viewer: { seesMoney: boolean }): boolean =>
  doc.type === 'purchase' && doc.noReceipt && !doc.blind && viewer.seesMoney;

/** Строки акта и итог; итог null, если хоть одна цена или количество скрыты — «0» вместо суммы не показывается. */
export function actRows(lines: ActLine[]): { rows: ActRow[]; total: Money | null } {
  const rows = lines.map((l) => {
    const price = l.pricePerUnit ?? null;
    return { id: l.id, name: l.productName, qty: l.qty, unit: l.unit, price, sum: price === null || l.qty === null ? null : Math.round(l.qty * price) };
  });
  const total = rows.every((r) => r.sum !== null) ? rows.reduce((s, r) => s + (r.sum ?? 0), 0) : null;
  return { rows, total };
}
