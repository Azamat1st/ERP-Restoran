import { getLocale, getTranslations } from 'next-intl/server';
import { getSettings, listSuppliers } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { listLegalEntities } from '@/domain/money';
import { getSupplierDebts, listPurchasers } from '@/domain/payables';
import type { Locale } from '@/domain/platform/types';
import { formatMoney } from '@/i18n/format';
import { DebtList } from '@/ui/debts/DebtList';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';
import { OpeningDebtForm, PayDebtForm, PayFromAdvanceForm } from './DebtForms';

/** «Долги поставщикам» сети (M-45 – M-48): по накладным оплачено / осталось / срок; оплата из главной кассы; начальный остаток долга. */
export default async function DebtsPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, locale, settings, view, suppliers, entities, purchasers] = await Promise.all([getTranslations('debts.ui'), getLocale() as Promise<Locale>, getSettings(),
    getSupplierDebts(ctx), listSuppliers(ctx, { activeOnly: true }), listLegalEntities(ctx, { activeOnly: true }), listPurchasers(ctx)]);
  if (!view.ok) return <NoAccess />;
  const money = (v: number) => formatMoney(v, { locale, symbol: settings.currencySymbol });
  const purchaserOptions = (purchasers.ok ? purchasers.data : []).map((p) => ({ id: p.id, label: p.name }));
  const entityOptions = (entities.ok ? entities.data : []).map((e) => ({ id: e.id, label: e.name }));
  return (
    <Screen titleKey="nav.tab.debts" backHref="/a/reports/purchases">
      <div className="flex flex-col gap-4">
        <DebtList view={view.data} showCredit canChangeDue={can(ctx.actor, 'debts.due_date')} />
        {view.data.suppliers.length > 0 && <h2 className="text-h2">{t('payTitle')}</h2>}
        {view.data.suppliers.map((s) => {
          const invoices = s.invoices.map((i) => ({ id: i.entryId, label: `${i.invoiceNumber ? `№ ${i.invoiceNumber} · ` : ''}${t('remaining', { amount: money(i.remaining) })}`,
            remaining: i.remaining, legalEntityId: i.legalEntityId }));
          return (
            <div key={s.supplierId} className="flex flex-col gap-3">
              <PayDebtForm supplierId={s.supplierId} supplierName={s.supplierName} currencySymbol={settings.currencySymbol} entities={entityOptions} invoices={invoices} />
              <PayFromAdvanceForm supplierId={s.supplierId} supplierName={s.supplierName} currencySymbol={settings.currencySymbol} entities={entityOptions}
                purchasers={purchaserOptions} invoices={invoices} />
            </div>
          );
        })}
        <OpeningDebtForm currencySymbol={settings.currencySymbol} entities={entityOptions} suppliers={(suppliers.ok ? suppliers.data : []).map((s) => ({ id: s.id, label: s.name }))} />
      </div>
    </Screen>
  );
}
