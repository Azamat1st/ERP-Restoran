import { notFound } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { getSettings } from '@/domain/catalog';
import type { Locale } from '@/domain/platform/types';
import { getCustomerPrices } from '@/domain/sales';
import { currentCtx } from '@/ui/identity/server';
import { NoAccess } from '@/ui/kit/NoAccess';
import { PricesForm } from '../../PricesForm';

/** Цены покупателю (R19): учредитель утверждает с датой начала и подсказкой «закупочная», гл. бухгалтер смотрит. */
export default async function CustomerPricesPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const { id } = await params;
  const [locale, settings, res] = await Promise.all([getLocale() as Promise<Locale>, getSettings(), getCustomerPrices(ctx, { customerId: id })]);
  if (!res.ok) return res.error.code === 'FORBIDDEN' ? <NoAccess /> : notFound();
  return <PricesForm data={res.data} currencySymbol={settings.currencySymbol} locale={locale} timeZone={settings.timezone} />;
}
