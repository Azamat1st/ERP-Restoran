import { getLocale, getTranslations } from 'next-intl/server';
import { getMainCash, listManagerCash, listTransfers } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import { listBankAccounts } from '@/domain/money';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { TransferList } from '@/app/cash/TransferList';
import { BankBody, parseBankTab, parseLineFilter } from '@/ui/bank/BankScreen';
import { currentCtx } from '@/ui/identity/server';
import { KpiCard } from '@/ui/kit/KpiCard';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { AuditForm, IssueDecision, IssueForm, ShortageButtons } from './MainCashForms';

type Step = 'check' | 'approve' | 'second_approve';

/** «Счета и переводы» сети: вкладки «Главная касса» (остаток, деньги у менеджеров, пересчёт, выдачи) и «Передачи» (все акты, недостачи). */
export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ tab?: string; status?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [{ tab: tabParam, status }, t, locale, settings] = await Promise.all([searchParams, getTranslations('transfers'), getLocale(), getSettings()]);
  const tb = await getTranslations('bank');
  const bankTab = tabParam === 'statements' || tabParam === 'lines' || tabParam === 'rules' ? parseBankTab(tabParam) : null;
  const tab = bankTab ?? (tabParam === 'transfers' ? 'transfers' : 'main');
  const money = (v: number) => formatMoney(v, { locale: locale as Locale, symbol: settings.currencySymbol });
  const tabs = [
    { id: 'main', label: t('main.tabMain'), href: '/a/money/accounts?tab=main' },
    { id: 'transfers', label: t('main.tabTransfers'), href: '/a/money/accounts?tab=transfers' },
    { id: 'statements', label: tb('tab.statements'), href: '/a/money/accounts?tab=statements' },
    { id: 'lines', label: tb('tab.lines'), href: '/a/money/accounts?tab=lines' },
    { id: 'rules', label: tb('tab.rules'), href: '/a/money/accounts?tab=rules' },
  ];
  if (bankTab) return <Screen titleKey="nav.accounts" tabs={{ items: tabs, activeId: tab }}><BankBody ctx={ctx} tab={bankTab} filter={parseLineFilter(status)} basePath="/a/money/accounts" /></Screen>;
  const [main, managers, open, all] = await Promise.all([getMainCash(ctx), listManagerCash(ctx), listTransfers(ctx, { onlyOpen: true }), listTransfers(ctx, { limit: 100 })]);
  if (!main.ok || !all.ok) return <NoAccess />;
  if (tab === 'transfers') {
    const shortages = all.data.filter((r) => r.shortageStatus === 'pending');
    return (
      <Screen titleKey="nav.accounts" tabs={{ items: tabs, activeId: tab }}>
        <div className="flex flex-col gap-4">
          {ctx.actor.role === 'admin' && shortages.length > 0 && (
            <section className="flex flex-col gap-3" data-testid="shortages">
              <h2 className="text-h2">{t('main.shortagesTitle')}</h2>
              {shortages.map((r) => (
                <div key={r.id} className="space-y-2">
                  <ListCard title={`${t(`kind.${r.kind}`)} № ${r.number}`} meta={r.authorName} value={money(r.shortageAmount ?? 0)} />
                  <ShortageButtons transferId={r.transferId} />
                </div>
              ))}
            </section>
          )}
          <TransferList rows={all.data} role={ctx.actor.role} />
        </div>
      </Screen>
    );
  }
  const [accounts, admins] = await Promise.all([listBankAccounts(ctx, { activeOnly: true }), listUsers(ctx, { role: 'admin', active: true })]);
  const last = main.data.lastAudit;
  return (
    <Screen titleKey="nav.accounts" tabs={{ items: tabs, activeId: tab }}>
      <div className="flex flex-col gap-4">
        <KpiCard variant="light" label={t('main.balance')} value={money(main.data.balance)} testId="main-balance" />
        <p className="text-small text-ink-muted">{last ? t('main.lastAudit', { at: formatDateTime(last.at, { locale: locale as Locale, timeZone: settings.timezone }), diff: money(last.diff) }) : t('main.noAudit')}</p>
        {open.ok && open.data.length > 0 && <TransferList rows={open.data} role={ctx.actor.role} />}
        {managers.ok && managers.data.length > 0 && (
          <section className="flex flex-col gap-2" data-testid="manager-cash">
            <h2 className="text-h2">{t('main.managers')}</h2>
            {managers.data.map((m) => <ListCard key={m.userId} title={m.name} meta={t('main.managerLine', { amount: money(m.onHand), days: m.heldDays })} />)}
          </section>
        )}
        <section className="flex flex-col gap-3" data-testid="pending-issues">
          <h2 className="text-h2">{t('main.pending')}</h2>
          {main.data.pendingIssues.length === 0 && <p className="text-small text-ink-muted">{t('main.noPending')}</p>}
          {main.data.pendingIssues.map((i) => (
            <div key={i.id} className="space-y-2">
              <ListCard title={`${t('docType.main_cash_issue')} № ${i.number}`} meta={i.next ? t('main.next', { step: t(`main.step.${i.next}`) }) : '—'} value={money(i.amount)} />
              {i.next && <IssueDecision docId={i.id} step={i.next as Step} />}
            </div>
          ))}
        </section>
        <AuditForm currencySymbol={settings.currencySymbol} />
        <IssueForm currencySymbol={settings.currencySymbol}
          accounts={accounts.ok ? accounts.data.map((a) => ({ id: a.id, label: `${a.bank} ${a.accountNumber}` })) : []}
          payees={admins.ok ? admins.data.map((u) => ({ id: u.id, label: u.fullName })) : []} />
      </div>
    </Screen>
  );
}
