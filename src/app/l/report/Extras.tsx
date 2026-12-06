'use client';

import { useTranslations } from 'next-intl';
import type { ShiftFormData } from '@/domain/cash';
import { CASH_MOVE_KINDS } from '@/domain/cash/types';
import { MoneyInput } from '@/ui/kit/MoneyInput';
import { SECONDARY_BUTTON } from '@/ui/kit/tone';
import { Choice, PhotoSlot, RowCard, RowList, Section, SelectField, TextField } from './fields';
import { emptyAdvance, emptyDiscount, emptyExpense, emptyMove, emptyRefund, expenseNeedsPhoto, type ExpenseRules, type FormState } from './model';

type Props = { data: ShiftFormData; state: FormState; onChange: (patch: Partial<FormState>) => void; rules: ExpenseRules };
type Patch<T> = (key: string, patch: Partial<T>) => void;
const patchRows = <T extends { key: string }>(rows: T[], key: string, patch: Partial<T>): T[] => rows.map((r) => (r.key === key ? { ...r, ...patch } : r));

/** Возвраты и скидки: у каждого причина (M-13); возврат по карте — с терминалом. */
export function Refunds({ data, state, onChange }: Props) {
  const t = useTranslations('cash.report');
  const sym = data.currencySymbol;
  const setRefund: Patch<FormState['refunds'][number]> = (key, patch) => onChange({ refunds: patchRows(state.refunds, key, patch) });
  const setDiscount: Patch<FormState['discounts'][number]> = (key, patch) => onChange({ discounts: patchRows(state.discounts, key, patch) });
  return (
    <Section title={t('refundsTitle')} hint={t('refundsHint')}>
      <RowList addLabel={t('addRefund')} onAdd={() => onChange({ refunds: [...state.refunds, emptyRefund()] })}>
        {state.refunds.map((r) => (
          <RowCard key={r.key} removeLabel={t('remove')} onRemove={() => onChange({ refunds: state.refunds.filter((x) => x.key !== r.key) })}>
            <Choice label={t('refundMethod')} value={r.method} onChange={(method) => setRefund(r.key, { method })} options={[{ id: 'cash', label: t('methodCash') }, { id: 'card', label: t('methodCard') }]} />
            {r.method === 'card' && (
              <SelectField label={t('terminalLabel')} placeholder={t('choose')} value={r.terminalId} onChange={(terminalId) => setRefund(r.key, { terminalId })}
                options={data.refs.terminals.map((x) => ({ id: x.id, label: t('terminal', { name: x.label }) }))} />
            )}
            <MoneyInput label={t('amount')} value={r.amount} currencySymbol={sym} onChange={(amount) => setRefund(r.key, { amount })} />
            <TextField label={t('reasonLabel')} value={r.reason} maxLength={300} onChange={(reason) => setRefund(r.key, { reason })} />
          </RowCard>
        ))}
      </RowList>
      <RowList addLabel={t('addDiscount')} onAdd={() => onChange({ discounts: [...state.discounts, emptyDiscount()] })}>
        {state.discounts.map((d) => (
          <RowCard key={d.key} removeLabel={t('remove')} onRemove={() => onChange({ discounts: state.discounts.filter((x) => x.key !== d.key) })}>
            <MoneyInput label={t('discountAmount')} value={d.amount} currencySymbol={sym} onChange={(amount) => setDiscount(d.key, { amount })} />
            <TextField label={t('reasonLabel')} value={d.reason} maxLength={300} onChange={(reason) => setDiscount(d.key, { reason })} />
          </RowCard>
        ))}
      </RowList>
    </Section>
  );
}

/** Расходы (M-14): из шаблона точки или своей статьёй, из кассы или «в долг» поставщику; от порога — фото чека. */
export function Expenses({ data, state, onChange, rules }: Props) {
  const t = useTranslations('cash.report');
  const sym = data.currencySymbol;
  const set: Patch<FormState['expenses'][number]> = (key, patch) => onChange({ expenses: patchRows(state.expenses, key, patch) });
  return (
    <Section title={t('expensesTitle')} hint={t('expensesHint')}>
      {data.refs.templates.length > 0 && (
        <div className="space-y-1">
          <p className="text-small font-semibold text-ink">{t('fromTemplate')}</p>
          <div className="flex flex-wrap gap-2">
            {data.refs.templates.map((tpl) => (
              <button key={tpl.id} type="button" className={SECONDARY_BUTTON}
                onClick={() => onChange({ expenses: [...state.expenses, { ...emptyExpense(), articleId: tpl.articleId, payee: tpl.label }] })}>{tpl.label}</button>
            ))}
          </div>
        </div>
      )}
      <RowList addLabel={t('addExpense')} onAdd={() => onChange({ expenses: [...state.expenses, emptyExpense()] })}>
        {state.expenses.map((e) => (
          <RowCard key={e.key} removeLabel={t('remove')} onRemove={() => onChange({ expenses: state.expenses.filter((x) => x.key !== e.key) })}>
            <SelectField label={t('article')} placeholder={t('choose')} value={e.articleId} onChange={(articleId) => set(e.key, { articleId })}
              options={data.refs.articles.map((a) => ({ id: a.id, label: a.name }))} />
            <TextField label={t('payee')} value={e.payee} maxLength={200} onChange={(payee) => set(e.key, { payee })} />
            <MoneyInput label={t('amount')} value={e.amount} currencySymbol={sym} onChange={(amount) => set(e.key, { amount })} />
            <Choice label={t('paidBy')} value={e.paidBy} onChange={(paidBy) => set(e.key, { paidBy })} options={[{ id: 'cash', label: t('paidCash') }, { id: 'debt', label: t('paidDebt') }]} />
            {e.paidBy === 'debt' && (
              <SelectField label={t('supplier')} placeholder={t('choose')} value={e.supplierId} onChange={(supplierId) => set(e.key, { supplierId })}
                options={data.refs.suppliers.map((s) => ({ id: s.id, label: s.name }))} />
            )}
            {expenseNeedsPhoto(e, rules) && (
              <PhotoSlot purpose="receipt" label={t('receiptPhoto')} fileId={e.photoFileId} onUploaded={(photoFileId) => set(e.key, { photoFileId })} onRemoved={() => set(e.key, { photoFileId: null })} />
            )}
          </RowCard>
        ))}
      </RowList>
    </Section>
  );
}

/** Авансы сотрудникам (M-15): месяц, сумма, подтверждение PIN работника; выше порога — «согласовано». */
export function Advances({ data, state, onChange, overLimit, onPin }: Props & { overLimit: ReadonlySet<string>; onPin: (key: string) => void }) {
  const t = useTranslations('cash.report');
  const sym = data.currencySymbol;
  const month = data.businessDate.slice(0, 7);
  const set: Patch<FormState['advances'][number]> = (key, patch) => onChange({ advances: patchRows(state.advances, key, patch) });
  return (
    <Section title={t('advancesTitle')} hint={t('advancesHint')}>
      <RowList addLabel={t('addAdvance')} onAdd={() => onChange({ advances: [...state.advances, emptyAdvance(month)] })}>
        {state.advances.map((a) => {
          const person = data.refs.employees.find((x) => x.id === a.employeeId);
          return (
            <RowCard key={a.key} removeLabel={t('remove')} onRemove={() => onChange({ advances: state.advances.filter((x) => x.key !== a.key) })}>
              <SelectField label={t('employee')} placeholder={t('choose')} value={a.employeeId} onChange={(employeeId) => set(a.key, { employeeId, pinConfirmed: false })}
                options={data.refs.employees.map((x) => ({ id: x.id, label: x.fullName }))} />
              <label className="block text-small font-semibold text-ink">
                {t('advanceMonth')}
                <input type="month" value={a.month} onChange={(e) => set(a.key, { month: e.target.value })} className="mt-1 min-h-control w-full rounded-control border border-line-input bg-white px-3 text-input" />
              </label>
              <MoneyInput label={t('amount')} value={a.amount} currencySymbol={sym} onChange={(amount) => set(a.key, { amount, pinConfirmed: false })} />
              {a.employeeId && overLimit.has(a.employeeId) && (
                <label className="flex items-start gap-2 rounded-control bg-peach p-3 text-body text-peach-text">
                  <input type="checkbox" checked={a.acknowledged} onChange={(e) => set(a.key, { acknowledged: e.target.checked })} className="mt-1 size-5" />
                  <span>{t('overLimit', { pct: data.thresholds.payrollAdvanceWarnPct })}</span>
                </label>
              )}
              {person && !person.hasPin && <p className="text-small text-ink-muted">{t('noPin')}</p>}
              {person?.hasPin && (a.pinConfirmed
                ? <p className="rounded-control bg-mint p-3 text-body font-semibold text-mint-text">{t('pinConfirmed')}</p>
                : <button type="button" disabled={!a.amount} onClick={() => onPin(a.key)} className={`${SECONDARY_BUTTON} w-full`}>{t('confirmPin')}</button>)}
            </RowCard>
          );
        })}
      </RowList>
    </Section>
  );
}

/** Движения кассы (M-16): инкассация, подотчёт, размен, деньги учредителя, прочий доход — ни одно не расход. */
export function Moves({ data, state, onChange }: Props) {
  const t = useTranslations('cash.report');
  const set: Patch<FormState['moves'][number]> = (key, patch) => onChange({ moves: patchRows(state.moves, key, patch) });
  return (
    <Section title={t('movesTitle')} hint={t('movesHint')}>
      <RowList addLabel={t('addMove')} onAdd={() => onChange({ moves: [...state.moves, emptyMove()] })}>
        {state.moves.map((m) => (
          <RowCard key={m.key} removeLabel={t('remove')} onRemove={() => onChange({ moves: state.moves.filter((x) => x.key !== m.key) })}>
            <SelectField label={t('moveKind')} placeholder={t('choose')} value={m.moveKind} onChange={(moveKind) => moveKind && set(m.key, { moveKind: moveKind as typeof m.moveKind })}
              options={CASH_MOVE_KINDS.map((k) => ({ id: k, label: t(`move.${k}`) }))} />
            {m.moveKind === 'other_income' && (data.refs.incomeArticles.length > 0
              ? <SelectField label={t('incomeArticle')} placeholder={t('choose')} value={m.incomeArticleId} onChange={(incomeArticleId) => set(m.key, { incomeArticleId })}
                  options={data.refs.incomeArticles.map((a) => ({ id: a.id, label: a.name }))} />
              : <p className="text-small text-ink-muted">{t('noIncomeArticles')}</p>)}
            <MoneyInput label={t('amount')} value={m.amount} currencySymbol={data.currencySymbol} onChange={(amount) => set(m.key, { amount })} />
            <TextField label={t('comment')} value={m.comment} maxLength={300} onChange={(comment) => set(m.key, { comment })} />
          </RowCard>
        ))}
      </RowList>
    </Section>
  );
}
