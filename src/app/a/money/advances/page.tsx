import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import { listBankAccounts } from '@/domain/money';
import { listAdvances, listPurchasers } from '@/domain/payables';
import type { Locale } from '@/domain/platform/types';
import { formatDateTime, formatMoney } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { ListCard } from '@/ui/kit/ListCard';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { DataTable } from '@/ui/table/DataTable';
import { AdvanceRowActions, IssueAdvanceForm, LimitForm } from './AdvanceForms';

/** «Подотчёт закупщиков» гл. бухгалтера (M-39 – M-43): выдача, шаги утверждения, приём возврата, проверка в срок и лимит. */
export default async function AdvancesPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, locale, settings, list, purchasers, accounts] = await Promise.all([getTranslations('advances'), getLocale() as Promise<Locale>, getSettings(),
    listAdvances(ctx), listPurchasers(ctx), listBankAccounts(ctx, { activeOnly: true })]);
  if (!list.ok || !purchasers.ok) return <NoAccess />;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const at = (iso: string) => formatDateTime(iso, { locale, timeZone: settings.timezone });
  const isChief = ctx.actor.role === 'chief_accountant';
  return (
    <Screen titleKey="nav.tab.advances" backHref="/a/reports/purchases">
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-3" data-testid="advance-list">
          {list.data.length === 0 && <p className="text-small text-ink-muted">{t('acc.empty')}</p>}
          {list.data.map((a) => (
            <div key={a.advanceId} className="space-y-2 rounded-card bg-white p-3" data-testid="advance-row">
              <ListCard title={a.purchaserName} tag={t(`status.${a.status}`)}
                meta={[t('acc.line', { issued: money(a.issued), spent: money(a.spent), returned: money(a.returned), balance: money(a.balance) }),
                  a.balance < 0 ? t('acc.minusHint', { amount: money(-a.balance) }) : null, a.dueAt ? t('acc.due', { at: at(a.dueAt) }) : null, a.approval ? t('acc.approvalNext', { step: t(`acc.step.${a.approval.step}`) }) : null].filter(Boolean).join(' · ')}
                value={money(a.amount)} />
              <AdvanceRowActions advanceId={a.advanceId} approval={a.approval} returnPending={a.returnPending} canCheck={isChief && a.status === 'reported'} />
              <LimitForm purchaserUserId={a.purchaserUserId} currencySymbol={settings.currencySymbol} />
            </div>
          ))}
        </section>
        <IssueAdvanceForm currencySymbol={settings.currencySymbol} purchasers={purchasers.data.map((p) => ({ id: p.id, label: p.name }))}
          accounts={accounts.ok ? accounts.data.map((b) => ({ id: b.id, label: `${b.bank} ${b.accountNumber}` })) : []} />
        <h2 className="text-h2">{t('ui.report24')}</h2>
        <DataTable reportId="advances" />
      </div>
    </Screen>
  );
}
