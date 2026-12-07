'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { addRuleAction, applyRulesAction, decideLineAction } from '@/ui/bank/actions';
import { OUT_FLOWS, IN_FLOWS, RULE_FLOWS } from '@/domain/bank/types';
import { FormStatus } from '@/ui/kit/FormStatus';
import { useSubmit } from '@/ui/kit/submit';
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/kit/tone';
import { formatDate } from '@/i18n/format';
import type { SavedTableMapping } from '@/domain/bank/table';
import { TableMappingFields, isTableFile, useTableStatement } from './TableMapping';

type Option = { id: string; label: string };

/** Итог загрузки: добавлено и дубли («уже были»), отдельно — строки файла, не ставшие платежами (итоги и пустые), и пропуски выписок. */
function uploadNotice(t: ReturnType<typeof useTranslations>, d: { added: number; skipped: number; skippedRows: number; replayed: boolean; gaps: { from: string; to: string }[] }): string {
  if (d.replayed) return t('upload.replayed');
  const rows = d.skippedRows > 0 ? ` ${t('upload.skipped', { count: d.skippedRows })}.` : '';
  return t('upload.done', { added: d.added, skipped: d.skipped }) + rows + d.gaps.map((g) => ` ${t('upload.gap', { from: formatDate(g.from), to: formatDate(g.to) })}`).join('');
}

/** Загрузка выписки: файл 1С (.txt), xlsx или таблица CSV/TSV; для xlsx и таблицы — счёт из списка, для таблицы — сопоставление колонок. Файл идёт в `POST /api/bank/statements`. */
export function UploadForm({ accounts, tableMappings, currencySymbol }: { accounts: Option[]; tableMappings: Record<string, SavedTableMapping>; currencySymbol: string }) {
  const t = useTranslations('bank');
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [accountId, setAccountId] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const table = useTableStatement(accounts, tableMappings);
  const isXlsx = file?.name.toLowerCase().endsWith('.xlsx') ?? false;
  const isTable = file ? isTableFile(file.name) : false;
  const send = useSubmit<{ added: number; skipped: number; skippedRows: number; replayed: boolean; gaps: { from: string; to: string }[]; balanceDiff: number | null }>(async () => {
    const form = new FormData();
    form.set('file', file!); form.set('format', isXlsx ? 'xlsx' : isTable ? 'table' : '1c'); form.set('accountId', accountId);
    if (isTable && table.mapping) form.set('mapping', JSON.stringify(table.mapping));
    const res = await fetch('/api/bank/statements', { method: 'POST', body: form });
    return res.json();
  }, { onDone: (d) => { setNotice(uploadNotice(t, d)); router.refresh(); } });
  const pickFile = async (next: File | null) => { setFile(next); setNotice(null); setAccountId(await table.read(next, accountId)); };
  const pickAccount = (id: string) => { setAccountId(id); table.accountChanged(id); };
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="bank-upload" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('upload.title')}</h2>
      <p className="text-small text-ink-muted">{t('upload.hint')}</p>
      <input type="file" accept=".txt,.xlsx,.csv,.tsv" className={INPUT} data-testid="bank-file" onChange={(e) => void pickFile(e.target.files?.[0] ?? null)} />
      {(isXlsx || isTable) && (
        <select className={INPUT} value={accountId} onChange={(e) => pickAccount(e.target.value)} data-testid="bank-account">
          <option value="">{t('upload.pickAccount')}</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
      )}
      {isTable && table.table && <TableMappingFields table={table.table} mapping={table.mapping} onChange={table.setMapping} preview={table.preview} currencySymbol={currencySymbol} />}
      <FormStatus state={send.state} onRetry={send.retry} />
      {notice && <p className="text-body" data-testid="bank-upload-result">{notice}</p>}
      <button type="submit" className={PRIMARY_BUTTON} disabled={!file || ((isXlsx || isTable) && !accountId) || (isTable && !table.preview?.ok) || send.state.kind === 'sending'}>{t('upload.submit')}</button>
    </form>
  );
}

type Suggestion = { requests: { id: string; number: string; payee: string; amountText: string }[]; supplier: string | null } | null;
type EmployeeOption = Option & { entityId: string | null };

/** Виды строки, которые разносит бухгалтер: список зависит от направления; «снятие наличных» — перевод в главную кассу. «Оплата долга» идёт через предложенные заявку или поставщика. */
const MANUAL_OUT = OUT_FLOWS.filter((f) => f !== 'debt_payment');
const MANUAL_IN = IN_FLOWS;
const needsArticle = (flow: string) => flow === 'expense';
const needsIncomeArticle = (flow: string) => flow === 'other_income';

/** Покупатель у «Оплаты от покупателя»: список действующих покупателей (по ИНН подставлен сам). */
function CustomerSelect({ customers, value, onChange, label }: { customers: Option[]; value: string; onChange: (id: string) => void; label: string }) {
  return (
    <select className={INPUT} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} data-testid="line-customer">
      <option value="">{label}</option>
      {customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
    </select>
  );
}

/**
 * Кнопки строки по статусу: «Предложено» — что предложено + подтвердить (при нескольких заявках — выбор одной; «Предложено» только из-за
 * уже введённого в ERP подтверждать нечего — там блок «Похоже на уже введённое»); «Возможный дубль» — «Тот же / Разные»; «Разобрать» — вид строки и «Исключить».
 */
export function LineActions({ lineId, status, direction, legalEntityId, articles, incomeArticles, employees, customers, suggestedCustomerId, suggestion, canSaveRule }: {
  lineId: string; status: string; direction: 'in' | 'out'; legalEntityId: string; articles: Option[]; incomeArticles: Option[]; employees: EmployeeOption[];
  customers: Option[]; suggestedCustomerId: string | null; suggestion: Suggestion; canSaveRule: boolean;
}) {
  const t = useTranslations('bank');
  const router = useRouter();
  const [flow, setFlow] = useState('');
  const [articleId, setArticleId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [customerId, setCustomerId] = useState(suggestedCustomerId ?? '');
  const [requestId, setRequestId] = useState(suggestion?.requests[0]?.id ?? '');
  const [saveRule, setSaveRule] = useState(false);
  const [failed, setFailed] = useState(false);
  const isIn = direction === 'in';
  const kinds = isIn ? MANUAL_IN : MANUAL_OUT;
  const own = employees.filter((e) => e.entityId === legalEntityId);
  const act = async (input: Parameters<typeof decideLineAction>[0]) => { const r = await decideLineAction(input); setFailed(!r.ok); if (r.ok) router.refresh(); };
  const ready = flow !== '' && (!needsArticle(flow) || articleId !== '') && (!needsIncomeArticle(flow) || articleId !== '') && (flow !== 'salary_advance' || employeeId !== '')
    && (flow !== 'salom_payment' || customerId !== '');
  const post = () => act({ lineId, decision: 'post', flow: flow as (typeof kinds)[number], ...(needsIncomeArticle(flow) ? { incomeArticleId: articleId } : needsArticle(flow) ? { articleId } : {}),
    ...(flow === 'salary_advance' ? { links: { employeeId } } : flow === 'salom_payment' ? { links: { customerId } } : {}), saveRule: saveRule && (RULE_FLOWS as readonly string[]).includes(flow) });
  return (
    <div className="flex flex-col gap-2" data-testid={`line-actions-${lineId}`}>
      {failed && <p role="alert" className="text-small" data-testid="line-failed">{t('line.failed')}</p>}
      {status === 'suggested' && suggestion && (suggestion.requests.length > 0 || suggestion.supplier || suggestedCustomerId) && (
        <div className="space-y-2" data-testid="line-suggestion">
          {suggestion.requests.length > 1 && (
            <select className={INPUT} value={requestId} onChange={(e) => setRequestId(e.target.value)} aria-label={t('line.pickRequest')} data-testid="line-request">
              {suggestion.requests.map((r) => <option key={r.id} value={r.id}>{`${r.number} · ${r.payee} · ${r.amountText}`}</option>)}
            </select>
          )}
          {suggestion.requests.length === 1 && <p className="text-small" data-testid="line-suggested-request">{t('line.suggestedRequest', { number: suggestion.requests[0].number, payee: suggestion.requests[0].payee, amount: suggestion.requests[0].amountText })}</p>}
          {suggestion.requests.length === 0 && suggestion.supplier && <p className="text-small">{t('line.suggestedSupplier', { name: suggestion.supplier })}</p>}
          {suggestedCustomerId && (
            <>
              <p className="text-small" data-testid="line-suggested-customer">{t('line.suggestedCustomer', { name: customers.find((c) => c.id === suggestedCustomerId)?.label ?? '—' })}</p>
              <CustomerSelect customers={customers} value={customerId} onChange={setCustomerId} label={t('line.customer')} />
            </>
          )}
          <button type="button" className={PRIMARY_BUTTON} disabled={Boolean(suggestedCustomerId) && customerId === ''} data-testid="line-confirm"
            onClick={() => void act({ lineId, decision: 'confirm', ...(requestId ? { links: { requestId } } : suggestedCustomerId ? { links: { customerId } } : {}) })}>{t('line.confirm')}</button>
        </div>
      )}
      {status === 'possible_duplicate' && (
        <div className="flex gap-2">
          <button type="button" className={SECONDARY_BUTTON} onClick={() => void act({ lineId, decision: 'same' })}>{t('line.same')}</button>
          <button type="button" className={SECONDARY_BUTTON} onClick={() => void act({ lineId, decision: 'different' })}>{t('line.different')}</button>
        </div>
      )}
      {(status === 'to_sort' || status === 'suggested') && (
        <>
          <select className={INPUT} value={flow} onChange={(e) => { setFlow(e.target.value); setArticleId(''); }} aria-label={t('line.kind')} data-testid="line-kind">
            <option value="">{t('line.kind')}</option>
            {kinds.map((f) => <option key={f} value={f}>{t(`flowKind.${f}`)}</option>)}
          </select>
          {(needsArticle(flow) || needsIncomeArticle(flow)) && (
            <select className={INPUT} value={articleId} onChange={(e) => setArticleId(e.target.value)} aria-label={t(isIn ? 'line.incomeArticle' : 'line.article')} data-testid="line-article">
              <option value="">{t(isIn ? 'line.incomeArticle' : 'line.article')}</option>
              {(isIn ? incomeArticles : articles).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          )}
          {flow === 'salary_advance' && (
            <select className={INPUT} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} aria-label={t('line.employee')} data-testid="line-employee">
              <option value="">{own.length ? t('line.employee') : t('line.noOfficial')}</option>
              {own.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
            </select>
          )}
          {flow === 'salom_payment' && status === 'to_sort' && <CustomerSelect customers={customers} value={customerId} onChange={setCustomerId} label={t('line.customer')} />}
          {canSaveRule && (RULE_FLOWS as readonly string[]).includes(flow) && <label className="flex items-center gap-2 text-small"><input type="checkbox" checked={saveRule} onChange={(e) => setSaveRule(e.target.checked)} />{t('line.saveRule')}</label>}
          <div className="flex gap-2">
            <button type="button" className={PRIMARY_BUTTON} disabled={!ready} data-testid="line-post" onClick={() => void post()}>{t('line.post')}</button>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => void act({ lineId, decision: 'exclude' })}>{t('line.exclude')}</button>
          </div>
        </>
      )}
    </div>
  );
}

/** Новое правило разноса (ИНН / получатель / слова → вид + статья) и «Применить» к неразобранным. Виды — те, что правило проводит само (`RULE_FLOWS`). */
export function RuleForm({ articles, incomeArticles }: { articles: Option[]; incomeArticles: Option[] }) {
  const t = useTranslations('bank');
  const router = useRouter();
  const [v, setV] = useState({ matchInn: '', matchPayee: '', matchWords: '', articleId: '', flow: 'expense' });
  const [applied, setApplied] = useState<number | null>(null);
  const send = useSubmit<unknown>((idempotencyKey) => addRuleAction({ idempotencyKey, ...v }), { onDone: () => router.refresh() });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const withArticle = needsArticle(v.flow) || needsIncomeArticle(v.flow);
  return (
    <form className="space-y-3 rounded-card bg-white p-4" data-testid="rule-form" onSubmit={(e) => { e.preventDefault(); void send.submit(); }}>
      <h2 className="text-h2">{t('rules.add')}</h2>
      <input className={INPUT} placeholder={t('rules.inn')} value={v.matchInn} onChange={set('matchInn')} />
      <input className={INPUT} placeholder={t('rules.payee')} value={v.matchPayee} onChange={set('matchPayee')} />
      <input className={INPUT} placeholder={t('rules.words')} value={v.matchWords} onChange={set('matchWords')} />
      <select className={INPUT} value={v.flow} onChange={(e) => setV({ ...v, flow: e.target.value, articleId: '' })} aria-label={t('rules.flow')} data-testid="rule-flow">
        {RULE_FLOWS.map((f) => <option key={f} value={f}>{t(`flowKind.${f}`)}</option>)}
      </select>
      {withArticle && (
        <select className={INPUT} value={v.articleId} onChange={set('articleId')} aria-label={t(needsArticle(v.flow) ? 'line.article' : 'line.incomeArticle')}>
          <option value="">{t(needsArticle(v.flow) ? 'line.article' : 'line.incomeArticle')}</option>
          {(needsArticle(v.flow) ? articles : incomeArticles).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
      )}
      <FormStatus state={send.state} onRetry={send.retry} />
      <div className="flex gap-2">
        <button type="submit" className={PRIMARY_BUTTON} disabled={(withArticle && !v.articleId) || !(v.matchInn || v.matchPayee || v.matchWords)}>{t('rules.save')}</button>
        <button type="button" className={SECONDARY_BUTTON} data-testid="apply-rules" onClick={async () => { const r = await applyRulesAction(); if (r.ok) { setApplied((r.data as { applied: number }).applied); router.refresh(); } }}>{t('rules.apply')}</button>
      </div>
      {applied !== null && <p className="text-small" data-testid="apply-result">{t('rules.applied', { count: applied })}</p>}
    </form>
  );
}
