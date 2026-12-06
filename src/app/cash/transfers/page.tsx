import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { withArticleLabels } from '@/ui/money/articleName';
import { getCashSummary, getExpenseForm, getPickupForm, listTransfers } from '@/domain/cash';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { ExpenseForm } from '../_forms/ExpenseForm';
import { HandoverForm } from '../_forms/HandoverForm';
import { PickupForm } from '../_forms/PickupForm';
import { TransferList } from '../TransferList';

/** Передачи менеджера кассы: снять кассу точки слепым пересчётом, сдать деньги в главную кассу, следить за «в пути». `?location=` — точка снятия. */
export default async function CashTransfersPage({ searchParams }: { searchParams: Promise<{ location?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [{ location }, t, tAll, locale, settings] = await Promise.all([searchParams, getTranslations('transfers.ui'), getTranslations(), getLocale(), getSettings()]);
  const served = ctx.actor.servedLocationIds ?? [];
  const [forms, summary, rows, expense] = await Promise.all([
    Promise.all(served.map((id) => getPickupForm(ctx, { locationId: id }))), getCashSummary(ctx), listTransfers(ctx, {}), getExpenseForm(ctx),
  ]);
  if (!summary.ok || !rows.ok) return <NoAccess />;
  const points = forms.flatMap((f) => (f.ok ? [f.data] : []));
  const current = points.find((p) => p.locationId === location) ?? points[0];
  const onHand = formatMoney(summary.data.onHand, { locale: locale as Locale, symbol: settings.currencySymbol });
  return (
    <Screen titleKey="nav.accounts">
      <div className="flex flex-col gap-4">
        <nav className="flex flex-wrap gap-2" aria-label={t('location')}>
          {points.map((p) => (
            <Link key={p.locationId} href={`/cash/transfers?location=${p.locationId}`} aria-current={p.locationId === current?.locationId ? 'page' : undefined}
              className={`inline-flex min-h-tap items-center rounded-pill px-4 text-body font-semibold ${p.locationId === current?.locationId ? 'bg-black text-white' : 'bg-white text-ink'}`}>{p.name}</Link>
          ))}
        </nav>
        {current && <PickupForm key={current.locationId} locationId={current.locationId} locationName={current.name} currencySymbol={settings.currencySymbol} />}
        <HandoverForm currencySymbol={settings.currencySymbol} onHandLabel={t('handoverHint', { amount: onHand })} />
        {expense.ok && <ExpenseForm articles={withArticleLabels(tAll, expense.data.articles)} max={expense.data.max} currencySymbol={settings.currencySymbol} />}
        <h2 className="text-h2">{t('history')}</h2>
        <TransferList rows={rows.data} role={ctx.actor.role} />
      </div>
    </Screen>
  );
}
