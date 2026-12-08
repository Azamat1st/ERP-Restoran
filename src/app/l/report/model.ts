// Состояние формы смены: строки с пустыми и неполными значениями, перевод в строки домена и обратно (из черновика сервера).
import type { CashMoveKind, ShiftLineInput } from '@/domain/cash/types';
import type { Id, Money } from '@/domain/platform/types';

export type CashEntry = { amount: Money | null; zNumber: string; checks: string; cumulative: Money | null; photoFileId: Id | null };
export type RefundRow = { key: string; method: 'cash' | 'card'; terminalId: Id | null; amount: Money | null; reason: string };
export type DiscountRow = { key: string; amount: Money | null; reason: string };
export type ExpenseRow = { key: string; articleId: Id | null; payee: string; amount: Money | null; paidBy: 'cash' | 'debt'; supplierId: Id | null; photoFileId: Id | null };
export type AdvanceRow = { key: string; employeeId: Id | null; month: string; amount: Money | null; acknowledged: boolean; pinConfirmed: boolean };
export type MoveRow = { key: string; moveKind: CashMoveKind; amount: Money | null; comment: string; incomeArticleId: string | null };

export type FormState = {
  /** Ключ — id ККТ, а у точки без ККТ — NO_REGISTER. */
  cash: Record<string, CashEntry>;
  card: Record<string, Money | null>;
  delivery: Record<string, Money | null>;
  refunds: RefundRow[]; discounts: DiscountRow[]; expenses: ExpenseRow[]; advances: AdvanceRow[]; moves: MoveRow[];
  closing: Money | null; diffComment: string; signerId: Id | null;
};

export const NO_REGISTER = '-';
export const emptyCash = (): CashEntry => ({ amount: null, zNumber: '', checks: '', cumulative: null, photoFileId: null });
export const newKey = (): string => crypto.randomUUID();

export const emptyRefund = (): RefundRow => ({ key: newKey(), method: 'cash', terminalId: null, amount: null, reason: '' });
export const emptyDiscount = (): DiscountRow => ({ key: newKey(), amount: null, reason: '' });
export const emptyExpense = (): ExpenseRow => ({ key: newKey(), articleId: null, payee: '', amount: null, paidBy: 'cash', supplierId: null, photoFileId: null });
export const emptyAdvance = (month: string): AdvanceRow => ({ key: newKey(), employeeId: null, month, amount: null, acknowledged: false, pinConfirmed: false });
export const emptyMove = (): MoveRow => ({ key: newKey(), moveKind: 'encashment', amount: null, comment: '', incomeArticleId: null });

export const emptyState = (): FormState => ({ cash: {}, card: {}, delivery: {}, refunds: [], discounts: [], expenses: [], advances: [], moves: [], closing: null, diffComment: '', signerId: null });

const toCount = (text: string): number | null => (/^\d{1,10}$/.test(text.trim()) ? Number(text.trim()) : null);
const filled = (amount: Money | null): amount is Money => amount !== null && amount > 0;

/** Минимум суммы, с которой чек расхода обязан быть сфотографирован. */
export type ExpenseRules = { receiptMinOf: (articleId: Id | null) => Money };

/** Расход требует фото чека: сумма не меньше порога статьи. */
export const expenseNeedsPhoto = (row: ExpenseRow, rules: ExpenseRules): boolean => row.amount !== null && row.amount > 0 && row.amount >= rules.receiptMinOf(row.articleId);

const isRowEmpty = (...values: (string | Money | null)[]): boolean => values.every((v) => v === null || v === '' || v === 0);

/** Сколько строк начато, но не дописано: сдача с ними заблокирована, чтобы ничего не пропало молча. */
export function incompleteCount(s: FormState, rules: ExpenseRules): number {
  let count = 0;
  for (const r of s.refunds) if (!isRowEmpty(r.amount, r.reason) && !(filled(r.amount) && r.reason.trim() && (r.method === 'cash' || r.terminalId))) count += 1;
  for (const d of s.discounts) if (!isRowEmpty(d.amount, d.reason) && !(filled(d.amount) && d.reason.trim())) count += 1;
  for (const e of s.expenses) {
    if (isRowEmpty(e.amount, e.payee) && e.articleId === null) continue;
    const ok = filled(e.amount) && e.articleId && e.payee.trim() && (e.paidBy === 'cash' || e.supplierId) && (!expenseNeedsPhoto(e, rules) || e.photoFileId);
    if (!ok) count += 1;
  }
  for (const a of s.advances) {
    const started = !isRowEmpty(a.amount) || a.employeeId !== null;
    if (started && !(filled(a.amount) && a.employeeId)) count += 1;
  }
  for (const m of s.moves) if ((!isRowEmpty(m.amount, m.comment) && !filled(m.amount)) || (m.moveKind === 'other_income' && filled(m.amount) && !m.incomeArticleId)) count += 1;
  return count;
}

/** Полные строки формы в виде, который принимает домен. */
export function toLines(s: FormState): ShiftLineInput[] {
  const lines: ShiftLineInput[] = [];
  for (const [key, c] of Object.entries(s.cash)) {
    if (c.amount === null) continue;
    lines.push({ kind: 'revenue_cash', registerId: key === NO_REGISTER ? null : key, amount: c.amount, zNumber: toCount(c.zNumber), checks: toCount(c.checks),
      cumulativeTotal: c.cumulative, photoFileId: c.photoFileId });
  }
  for (const [terminalId, amount] of Object.entries(s.card)) if (amount !== null) lines.push({ kind: 'revenue_card', terminalId, amount });
  for (const [aggregatorId, amount] of Object.entries(s.delivery)) if (amount !== null) lines.push({ kind: 'revenue_delivery', aggregatorId, amount });
  for (const r of s.refunds) if (filled(r.amount) && r.reason.trim() && (r.method === 'cash' || r.terminalId)) lines.push({ kind: 'refund', method: r.method, terminalId: r.method === 'card' ? r.terminalId : null, amount: r.amount, reason: r.reason.trim() });
  for (const d of s.discounts) if (filled(d.amount) && d.reason.trim()) lines.push({ kind: 'discount', amount: d.amount, reason: d.reason.trim() });
  for (const e of s.expenses) {
    if (filled(e.amount) && e.articleId && e.payee.trim() && (e.paidBy === 'cash' || e.supplierId)) {
      lines.push({ kind: 'expense', articleId: e.articleId, payee: e.payee.trim(), amount: e.amount, paidBy: e.paidBy, supplierId: e.paidBy === 'debt' ? e.supplierId : null, photoFileId: e.photoFileId });
    }
  }
  for (const a of s.advances) if (filled(a.amount) && a.employeeId) lines.push({ kind: 'advance', employeeId: a.employeeId, month: a.month, amount: a.amount, acknowledged: a.acknowledged });
  for (const m of s.moves) if (filled(m.amount)) lines.push({ kind: 'cash_move', moveKind: m.moveKind, amount: m.amount, comment: m.comment.trim() || null, incomeArticleId: m.moveKind === 'other_income' ? m.incomeArticleId : null });
  return lines;
}

/** Обратно: строки черновика сервера → состояние формы (поля, которых в строках нет, остаются пустыми). */
export function fromLines(lines: readonly unknown[]): FormState {
  const s = emptyState();
  const cash: Record<string, CashEntry> = {};
  const card: Record<string, Money | null> = {};
  const delivery: Record<string, Money | null> = {};
  const refunds: RefundRow[] = []; const discounts: DiscountRow[] = []; const expenses: ExpenseRow[] = []; const advances: AdvanceRow[] = []; const moves: MoveRow[] = [];
  for (const raw of lines as ShiftLineInput[]) {
    switch (raw.kind) {
      case 'revenue_cash': cash[raw.registerId ?? NO_REGISTER] = { amount: raw.amount, zNumber: raw.zNumber == null ? '' : String(raw.zNumber), checks: raw.checks == null ? '' : String(raw.checks), cumulative: raw.cumulativeTotal ?? null, photoFileId: raw.photoFileId ?? null }; break;
      case 'revenue_card': card[raw.terminalId] = raw.amount; break;
      case 'revenue_delivery': delivery[raw.aggregatorId] = raw.amount; break;
      case 'refund': refunds.push({ key: newKey(), method: raw.method, terminalId: raw.terminalId ?? null, amount: raw.amount, reason: raw.reason }); break;
      case 'discount': discounts.push({ key: newKey(), amount: raw.amount, reason: raw.reason }); break;
      case 'expense': expenses.push({ key: newKey(), articleId: raw.articleId, payee: raw.payee, amount: raw.amount, paidBy: raw.paidBy, supplierId: raw.supplierId ?? null, photoFileId: raw.photoFileId ?? null }); break;
      case 'advance': advances.push({ key: newKey(), employeeId: raw.employeeId, month: raw.month, amount: raw.amount, acknowledged: raw.acknowledged === true,
        pinConfirmed: (raw as { pinConfirmed?: unknown }).pinConfirmed === true }); break;
      case 'cash_move': moves.push({ key: newKey(), moveKind: raw.moveKind, amount: raw.amount, comment: raw.comment ?? '', incomeArticleId: raw.incomeArticleId ?? null }); break;
    }
  }
  return { ...s, cash, card, delivery, refunds, discounts, expenses, advances, moves };
}

/** Состояние из черновика устройства: проверка формы, чтобы чужой или старый ключ не сломал экран. */
export function isFormState(value: unknown): value is FormState {
  const v = value as FormState | null;
  return Boolean(v) && typeof v === 'object' && Array.isArray(v?.refunds) && Array.isArray(v?.expenses) && Array.isArray(v?.advances) && Array.isArray(v?.moves)
    && Array.isArray(v?.discounts) && typeof v?.cash === 'object' && typeof v?.card === 'object' && typeof v?.delivery === 'object';
}
