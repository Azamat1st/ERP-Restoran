import { getTranslations } from 'next-intl/server';
import { BankBody, parseBankTab, parseLineFilter } from '@/ui/bank/BankScreen';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';

/** «Счета и переводы» бухгалтера по ИП (M-53 – M-57): выписки, строки к разбору, правила разноса. */
export default async function IpAccountsPage({ searchParams }: { searchParams: Promise<{ tab?: string; status?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [{ tab: param, status }, t] = await Promise.all([searchParams, getTranslations('bank')]);
  const tab = parseBankTab(param);
  const items = (['statements', 'lines', 'rules'] as const).map((id) => ({ id, label: t(`tab.${id}`), href: `/ip/accounts?tab=${id}` }));
  return <Screen titleKey="nav.accounts" backHref="/ip" tabs={{ items, activeId: tab }}><BankBody ctx={ctx} tab={tab} filter={parseLineFilter(status)} basePath="/ip/accounts" /></Screen>;
}
