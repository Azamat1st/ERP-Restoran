import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { listAggregators, listBankAccounts, listLegalEntities, listTerminals } from '@/domain/money';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { RefBlock } from '@/ui/money/RefBlock';

/** «Эквайринг и ИП» бухгалтера по ИП: его ИП, счета, терминалы — только смотреть (сверки и неделя банка — таск 26). */
export default async function IpAcquiringPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const t = await getTranslations();
  const [entities, accounts, terminals, aggregators, locs] = await Promise.all([
    listLegalEntities(ctx, { activeOnly: true }), listBankAccounts(ctx, { activeOnly: true }), listTerminals(ctx, { activeOnly: true }),
    listAggregators(ctx, { activeOnly: true }), listLocations(ctx, {}),
  ]);
  const locName = (id: string) => (locs.ok ? locs.data.find((l) => l.id === id)?.name : null) ?? '—';
  const leName = (id: string) => (entities.ok ? entities.data.find((e) => e.id === id)?.name : null) ?? '—';
  const noRate = (p: number | null) => (p === null ? t('money.refs.meta.noRate') : t('money.refs.meta.rate', { pct: p }));
  return (
    <Screen titleKey="money.refs.title.ipAcquiring">
      <div className="space-y-6" data-testid="ip-acquiring">
        <RefBlock title={t('money.refs.block.entities')} empty={t('money.refs.empty')}
          items={(entities.ok ? entities.data : []).map((e) => ({ id: e.id, title: e.name, meta: [e.inn, e.taxRegime].filter(Boolean).join(' · ') || '—' }))} />
        <RefBlock title={t('money.refs.block.accounts')} empty={t('money.refs.empty')}
          items={(accounts.ok ? accounts.data : []).map((a) => ({ id: a.id, title: t('money.refs.meta.account', { bank: a.bank, number: a.accountNumber }), meta: leName(a.legalEntityId) }))} />
        <RefBlock title={t('money.refs.block.terminals')} empty={t('money.refs.empty')}
          items={(terminals.ok ? terminals.data : []).map((x) => ({ id: x.id, title: `${locName(x.locationId)} · ${x.reconCode ?? '—'}`, meta: `${leName(x.legalEntityId)} · ${noRate(x.pct)}` }))} />
        <RefBlock title={t('money.refs.block.aggregators')} empty={t('money.refs.empty')}
          items={(aggregators.ok ? aggregators.data : []).map((x) => ({ id: x.id, title: x.name, meta: noRate(x.pct) }))} />
      </div>
    </Screen>
  );
}
