import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { listAggregators, listBankAccounts, listLegalEntities, listTerminals } from '@/domain/money';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { RefBlock } from '@/ui/money/RefBlock';
import { ReconTab } from '@/ui/money/recon/ReconTab';
import { WeekTab } from '@/ui/money/recon/WeekTab';

/** «Эквайринг и ИП» бухгалтера по ИП: его ИП, счета, терминалы — только смотреть (сверки и неделя банка — таск 26). */
type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

export default async function IpAcquiringPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const tab = one(sp.tab) === 'recon' || one(sp.tab) === 'week' ? one(sp.tab) as 'recon' | 'week' : 'mine';
  const tabs = [{ id: 'recon', label: t('bank.tab.recon'), href: '/ip/acquiring?tab=recon' }, { id: 'week', label: t('bank.tab.week'), href: '/ip/acquiring?tab=week' },
    { id: 'mine', label: t('money.refs.tab.entities'), href: '/ip/acquiring' }];
  const [entities, accounts, terminals, aggregators, locs] = await Promise.all([
    listLegalEntities(ctx, { activeOnly: true }), listBankAccounts(ctx, { activeOnly: true }), listTerminals(ctx, { activeOnly: true }),
    listAggregators(ctx, { activeOnly: true }), listLocations(ctx, {}),
  ]);
  const locName = (id: string) => (locs.ok ? locs.data.find((l) => l.id === id)?.name : null) ?? '—';
  const leName = (id: string) => (entities.ok ? entities.data.find((e) => e.id === id)?.name : null) ?? '—';
  const noRate = (p: number | null) => (p === null ? t('money.refs.meta.noRate') : t('money.refs.meta.rate', { pct: p }));
  return (
    <Screen titleKey="money.refs.title.ipAcquiring" tabs={{ items: tabs, activeId: tab }}>
      {tab === 'recon' && <ReconTab ctx={ctx} base="/ip/acquiring" week={one(sp.week)} open={one(sp.open)} />}
      {tab === 'week' && <WeekTab ctx={ctx} base="/ip/acquiring" week={one(sp.week)} />}
      {tab === 'mine' && <div className="space-y-6" data-testid="ip-acquiring">
        <RefBlock title={t('money.refs.block.entities')} empty={t('money.refs.empty')}
          items={(entities.ok ? entities.data : []).map((e) => ({ id: e.id, title: e.name, meta: [e.inn, e.taxRegime].filter(Boolean).join(' · ') || '—' }))} />
        <RefBlock title={t('money.refs.block.accounts')} empty={t('money.refs.empty')}
          items={(accounts.ok ? accounts.data : []).map((a) => ({ id: a.id, title: t('money.refs.meta.account', { bank: a.bank, number: a.accountNumber }), meta: leName(a.legalEntityId) }))} />
        <RefBlock title={t('money.refs.block.terminals')} empty={t('money.refs.empty')}
          items={(terminals.ok ? terminals.data : []).map((x) => ({ id: x.id, title: `${locName(x.locationId)} · ${x.reconCode ?? '—'}`, meta: `${leName(x.legalEntityId)} · ${noRate(x.pct)}` }))} />
        <RefBlock title={t('money.refs.block.aggregators')} empty={t('money.refs.empty')}
          items={(aggregators.ok ? aggregators.data : []).map((x) => ({ id: x.id, title: x.name, meta: noRate(x.pct) }))} />
      </div>}
    </Screen>
  );
}
