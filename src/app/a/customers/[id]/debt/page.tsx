import { notFound } from 'next/navigation';
import { getSettings } from '@/domain/catalog';
import { getCustomer, getCustomerDebt } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { DebtAdjustForm } from './DebtAdjustForm';

/** «Поправка долга» (A01): только учредитель — сумма ±, дата не позже сегодня, причина обязательна; права и проверки — в домене. */
export default async function CustomerDebtAdjustPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const [customer, debt, settings] = await Promise.all([getCustomer(ctx, { id }), getCustomerDebt(ctx, { customerId: id }), getSettings()]);
  if (!customer.ok) return customer.error.code === 'FORBIDDEN' ? <NoAccess /> : notFound();
  if (!debt.ok || !debt.data.canAdjust) return <NoAccess />;
  return <DebtAdjustForm customerId={id} customerName={customer.data.name} today={debt.data.today} currencySymbol={settings.currencySymbol} />;
}
