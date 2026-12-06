import { getTranslations } from 'next-intl/server';
import { defaultPayrollMonth } from '@/domain/payroll';
import { isMonth } from '@/domain/payroll/shared';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { OFFICIAL_TABS, OfficialBody, parseOfficialTab } from '@/ui/payroll/official/OfficialScreen';

/** «Зарплата» бухгалтера по ИП: официальная часть из 1С (M-79) и реестр выплат (M-100). */
export default async function IpPayrollPage({ searchParams }: { searchParams: Promise<{ tab?: string; month?: string }> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [{ tab: param, month: monthParam }, t] = await Promise.all([searchParams, getTranslations('payroll.official')]);
  const tab = parseOfficialTab(param);
  const month = monthParam && isMonth(monthParam) ? monthParam : await defaultPayrollMonth(ctx.now);
  const items = OFFICIAL_TABS.map((id) => ({ id, label: t(`tabs.${id}`), href: `/ip/payroll?tab=${id}&month=${month}` }));
  return <Screen titleKey="nav.payrollOfficial" backHref="/ip" tabs={{ items, activeId: tab }}><OfficialBody ctx={ctx} tab={tab} month={month} /></Screen>;
}
