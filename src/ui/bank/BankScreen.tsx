import { getLocale, getTranslations } from 'next-intl/server';
import { articleLabel } from '@/ui/money/articleName';
import { countBankLines, listBankRules, listBankLines, listStatementGaps, listStatements, listTableMappings, type BankLineStatus, type RecordedCandidate } from '@/domain/bank';
import { listEmployees } from '@/domain/payroll';
import { listCustomerOptions } from '@/domain/sales';
import { getSettings } from '@/domain/catalog';
import { listBankAccounts, listExpenseArticles, listIncomeArticles } from '@/domain/money';
import type { Ctx, Locale } from '@/domain/platform/types';
import { formatDate, formatMoney } from '@/i18n/format';
import { EmptyState } from '@/ui/kit/EmptyState';
import { ListCard } from '@/ui/kit/ListCard';
import { Tabs } from '@/ui/kit/Tabs';
import { NoAccess } from '@/ui/kit/NoAccess';
import { LineActions, RuleForm, UploadForm } from './BankForms';
import { RecordedHint, ReopenLine } from './RecordedActions';

export type BankTab = 'statements' | 'lines' | 'rules';
export const parseBankTab = (v?: string): BankTab => (v === 'lines' || v === 'rules' ? v : 'statements');

/** Фильтр строк: `open` — всё, что ждёт решения; остальное — пять статусов M-54. */
export const LINE_FILTERS = ['open', 'to_sort', 'suggested', 'possible_duplicate', 'posted', 'excluded'] as const;
export type LineFilter = (typeof LINE_FILTERS)[number];
export const parseLineFilter = (v?: string): LineFilter => (LINE_FILTERS as readonly string[]).includes(v ?? '') ? (v as LineFilter) : 'open';
const OPEN_STATUSES: BankLineStatus[] = ['suggested', 'to_sort', 'possible_duplicate'];

/** Содержимое вкладок «Счета и выписки», «Строки к разбору», «Правила разноса» — общее для `/ip/accounts` и `/a/money/accounts`. */
export async function BankBody({ ctx, tab, filter = 'open', basePath }: { ctx: Ctx; tab: BankTab; filter?: LineFilter; basePath: string }) {
  const [t, tAll, locale, settings] = await Promise.all([getTranslations('bank'), getTranslations(), getLocale(), getSettings()]);
  const money = (v: number | null) => (v === null ? '—' : formatMoney(v, { locale: locale as Locale, symbol: settings.currencySymbol }));
  const [accounts, articles, incomes] = await Promise.all([listBankAccounts(ctx, { activeOnly: true }), listExpenseArticles(ctx), listIncomeArticles(ctx, { activeOnly: true })]);
  const articleOptions = articles.ok ? articles.data.filter((a) => a.isActive !== false).map((a) => ({ id: a.id, label: articleLabel(tAll, a) })) : [];
  const incomeOptions = incomes.ok ? incomes.data.map((a) => ({ id: a.id, label: articleLabel(tAll, a) })) : [];
  if (tab === 'statements') {
    const [st, gaps, mappings] = await Promise.all([listStatements(ctx), listStatementGaps(ctx), listTableMappings(ctx)]);
    if (!st.ok || !accounts.ok) return <NoAccess />;
    return (
      <div className="flex flex-col gap-4">
        <UploadForm accounts={accounts.data.map((a) => ({ id: a.id, label: `${a.bank} ${a.accountNumber}` }))} tableMappings={mappings.ok ? Object.fromEntries(mappings.data) : {}} currencySymbol={settings.currencySymbol} />
        {gaps.ok && gaps.data.length > 0 && (
          <section className="flex flex-col gap-2" data-testid="statement-gaps">
            <h2 className="text-h2">{t('gaps.title')}</h2>
            {gaps.data.map((g) => <ListCard key={`${g.accountNumber}-${g.from}`} title={t('gaps.item', { account: `${g.bank} ${g.accountNumber}`, from: formatDate(g.from), to: formatDate(g.to) })} meta="" />)}
          </section>
        )}
        {st.data.length === 0 && <EmptyState titleKey="bank.statements.empty" />}
        {st.data.map((s) => <ListCard key={s.id} title={`${s.bank} ${s.accountNumber}`} meta={`${formatDate(s.periodFrom)} — ${formatDate(s.periodTo)}`} value={money(s.closing)} />)}
      </div>
    );
  }
  if (tab === 'lines') {
    /**
     * «Расход № 12 от 03.12.2026 на 15 000 ₽ · ООО Аренда · «Аренда»»: вид, документ или сотрудник, дата, сумма, контрагент, статья.
     * Смена и выплата без имени (бух. по ИП получателя не видит) — «Вид от даты на сумму».
     */
    const describe = (c: RecordedCandidate) => {
      const base = { flow: tAll(`reports.moneyFlow.${c.flow}`), date: formatDate(c.date), amount: money(c.amount) };
      const what = c.source.kind === 'doc' ? t('recorded.source.doc', { ...base, number: c.source.number })
        : c.source.kind === 'payout' && c.source.employee ? t('recorded.source.payout', { ...base, employee: c.source.employee }) : t('recorded.source.other', base);
      return [what, c.text, c.article ? `«${articleLabel(tAll, c.article)}»` : null].filter(Boolean).join(' · ');
    };
    const statuses = filter === 'open' ? OPEN_STATUSES : [filter];
    const [lines, counts, people, buyers] = await Promise.all([listBankLines(ctx, { statuses }), countBankLines(ctx), listEmployees(ctx), listCustomerOptions(ctx)]);
    const customers = buyers.ok ? buyers.data.map((c) => ({ id: c.id, label: c.name })) : [];
    if (!lines.ok || !counts.ok) return <NoAccess />;
    const employees = people.ok ? people.data.filter((e) => e.employment === 'official' && e.status === 'active').map((e) => ({ id: e.id, label: e.fullName, entityId: e.employerLegalEntityId })) : [];
    const countOf = (f: LineFilter) => (f === 'open' ? OPEN_STATUSES.reduce((n, x) => n + counts.data[x], 0) : counts.data[f]);
    const filterTabs = LINE_FILTERS.map((f) => ({ id: f, label: t(f === 'open' ? 'filter.open' : `status.${f}`), href: `${basePath}?tab=lines&status=${f}`, count: countOf(f), tourId: `line-filter-${f}` }));
    return (
      <div className="flex flex-col gap-4" data-testid="bank-lines">
        <Tabs tabs={filterTabs} activeId={filter} />
        {lines.data.length === 0 && <EmptyState titleKey="bank.lines.empty" />}
        {lines.data.map((l) => (
          <div key={l.id} className="space-y-2" data-testid={`bank-line-${l.status}`}>
            <ListCard title={`${l.counterpartyName ?? '—'} · ${formatDate(l.date)}`}
              meta={[t(`status.${l.status}`), (l.status === 'excluded' || l.status === 'to_sort') && l.note && t.has(`reason.${l.note}`) ? t(`reason.${l.note}`) : null, l.status === 'posted' && l.flow ? t(`flowKind.${l.flow}`) : null, l.purpose].filter(Boolean).join(' · ')}
              value={`${l.direction === 'out' ? '−' : '+'}${money(l.amount)}`} />
            {OPEN_STATUSES.includes(l.status) && l.recorded.length > 0 && <RecordedHint lineId={l.id} items={l.recorded.map((c) => ({ movementId: c.movementId, text: describe(c) }))} />}
            {l.status === 'excluded' && l.note === 'alreadyInErp' && <ReopenLine lineId={l.id} matched={l.recordedAs ? describe(l.recordedAs) : null} reversed={l.recordedAs?.reversed ?? false} />}
            {OPEN_STATUSES.includes(l.status) && <LineActions lineId={l.id} status={l.status} direction={l.direction} legalEntityId={l.legalEntityId} articles={articleOptions} incomeArticles={incomeOptions}
              employees={employees} customers={customers} suggestedCustomerId={typeof l.links?.customerId === 'string' ? l.links.customerId : null} suggestion={l.suggestion ? { ...l.suggestion, requests: l.suggestion.requests.map((q) => ({ id: q.id, number: q.number, payee: q.payee, amountText: money(q.amount) })) } : null} canSaveRule />}
          </div>
        ))}
      </div>
    );
  }
  const rules = await listBankRules(ctx);
  if (!rules.ok) return <NoAccess />;
  return (
    <div className="flex flex-col gap-4" data-testid="bank-rules">
      <RuleForm articles={articleOptions} incomeArticles={incomeOptions} />
      {rules.data.map((r) => <ListCard key={r.id} title={[r.matchInn, r.matchPayee, r.matchWords].filter(Boolean).join(' · ')} meta={`${t(`flowKind.${r.flow}`)} · #${r.priority}`} />)}
    </div>
  );
}
