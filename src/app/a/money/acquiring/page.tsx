import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import {
  listAggregators, listBankAccounts, listCashRegisters, listLegalEntities, listTerminals,
} from '@/domain/money';
import { can } from '@/domain/identity/permissions';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { ImportLink } from '@/ui/money/ImportLink';
import { ReconTab } from '@/ui/money/recon/ReconTab';
import { WeekTab } from '@/ui/money/recon/WeekTab';
import { Tag } from '@/ui/kit/Tag';
import { EditSheet, RefBlock, type RefItem } from '@/ui/money/RefBlock';
import {
  saveAggregatorAction, saveBankAccountAction, saveCashRegisterAction, saveLegalEntityAction, saveRateAction, saveTerminalAction,
  setRefActiveAction,
} from '../actions';

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

/** «Эквайринг и ИП» сети: справочная часть (ИП и счета; ККТ, терминалы, агрегаторы и комиссии). Сверки и неделя банка — таск 26. */
export default async function AcquiringPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const tabParam = one(sp.tab);
  const tab = tabParam === 'equipment' || tabParam === 'recon' || tabParam === 'week' ? tabParam : 'entities';
  const editId = one(sp.edit);
  const canManage = can(ctx.actor, 'money.refs.manage');
  const [entities, accounts, registers, terminals, aggregators, locs, ipUsers] = await Promise.all([
    listLegalEntities(ctx), listBankAccounts(ctx), listCashRegisters(ctx), listTerminals(ctx), listAggregators(ctx),
    listLocations(ctx, {}), canManage ? listUsers(ctx, { role: 'ip_accountant', active: true }) : Promise.resolve(null),
  ]);
  const rows = <T,>(r: { ok: boolean; data?: T[] }) => (r.ok && r.data ? r.data : []);
  const le = rows(entities); const acc = rows(accounts); const reg = rows(registers); const term = rows(terminals); const agg = rows(aggregators);
  const loc = locs.ok ? locs.data : [];
  const leName = (id: string | null) => le.find((e) => e.id === id)?.name ?? '—';
  const locName = (id: string) => loc.find((l) => l.id === id)?.name ?? '—';
  const opt = (list: { id: string; name: string }[], withEmpty = false) => [...(withEmpty ? [{ value: '', label: t('money.refs.opt.none') }] : []), ...list.map((x) => ({ value: x.id, label: x.name }))];
  const here = (extra = '') => `/a/money/acquiring?tab=${tab}${extra}`;
  const item = (r: { id: string; isActive: boolean }, title: string, meta: string): RefItem => ({
    id: r.id, title, meta, href: canManage ? here(`&edit=${r.id}`) : undefined, tag: r.isActive ? undefined : <Tag tone="neutral">{t('money.refs.inactive')}</Tag>,
  });
  const panel = (r: { id: string; isActive: boolean; label: string } | undefined, kind: Parameters<typeof setRefActiveAction>[0], form: React.ReactNode) =>
    r && (
      <EditSheet title={`${t('money.refs.edit')}: ${r.label}`} closeHref={here()} closeLabel={t('common.action.cancel')}>
        {form}
        <ActionButton labelKey={r.isActive ? 'money.refs.archive' : 'money.refs.restore'} action={setRefActiveAction.bind(null, kind, r.id, !r.isActive)} />
      </EditSheet>
    );
  const label = (k: string) => `money.refs.f.${k}`;
  const text = (name: string): FormField => ({ name, labelKey: label(name), kind: 'text' });
  const select = (name: string, options: { value: string; label: string }[]): FormField => ({ name, labelKey: label(name), kind: 'select', options });
  const entityFields: FormField[] = [text('name'), text('inn'), text('taxRegime'),
    select('accountantUserId', [{ value: '', label: t('money.refs.opt.none') }, ...(ipUsers?.ok ? ipUsers.data.map((u) => ({ value: u.id, label: u.fullName })) : [])])];
  const accountFields: FormField[] = [select('legalEntityId', opt(le.filter((e) => e.isActive))), text('bank'), text('accountNumber')];
  const registerFields: FormField[] = [select('locationId', opt(loc)), select('legalEntityId', opt(le.filter((e) => e.isActive))), text('name'), { name: 'hasCumulativeTotal', labelKey: label('hasCumulativeTotal'), kind: 'checkbox' }];
  const terminalFields: FormField[] = [select('locationId', opt(loc)), select('legalEntityId', opt(le.filter((e) => e.isActive))),
    select('bankAccountId', [{ value: '', label: t('money.refs.opt.none') }, ...acc.map((a) => ({ value: a.id, label: `${a.bank} · ${a.accountNumber}` }))]), text('reconCode')];
  const aggregatorFields: FormField[] = [text('name'), text('payeeMatch')];
  const rateFields: FormField[] = [
    select('target', [...term.map((x) => ({ value: `terminal:${x.id}`, label: `${locName(x.locationId)} · ${x.reconCode ?? x.id.slice(0, 6)}` })), ...agg.map((x) => ({ value: `aggregator:${x.id}`, label: x.name }))]),
    { name: 'pct', labelKey: label('pct'), kind: 'decimal' }, text('effectiveFrom'),
  ];
  const newForm = (fields: FormField[], action: React.ComponentProps<typeof EntityForm>['action']) => canManage && (
    <details className="rounded-card bg-white p-4"><summary className="min-h-tap cursor-pointer text-body font-semibold">{t('money.refs.new')}</summary>
      <div className="pt-3"><EntityForm submitLabelKey="common.action.save" action={action} fields={fields} /></div></details>
  );
  const tabs = [
    { id: 'recon', label: t('bank.tab.recon'), href: '/a/money/acquiring?tab=recon' },
    { id: 'week', label: t('bank.tab.week'), href: '/a/money/acquiring?tab=week' },
    { id: 'entities', label: t('money.refs.tab.entities'), href: '/a/money/acquiring?tab=entities' },
    { id: 'equipment', label: t('money.refs.tab.equipment'), href: '/a/money/acquiring?tab=equipment' },
  ];
  const pctMeta = (p: number | null) => (p === null ? t('money.refs.meta.noRate') : t('money.refs.meta.rate', { pct: p }));
  return (
    <Screen titleKey="money.refs.title.acquiring" tabs={{ items: tabs, activeId: tab }}>
      {tab === 'recon' && <ReconTab ctx={ctx} base="/a/money/acquiring" week={one(sp.week)} open={one(sp.open)} />}
      {tab === 'week' && <WeekTab ctx={ctx} base="/a/money/acquiring" week={one(sp.week)} />}
      {(tab === 'entities' || tab === 'equipment') && <>
      {canManage && <ImportLink kind="legal_entity" />}
      <div className="space-y-6">
        {!canManage && <p className="text-small text-ink-muted">{t('money.refs.viewOnly')}</p>}
        {tab === 'entities' ? (<>
          <RefBlock title={t('money.refs.block.entities')} empty={t('money.refs.empty')}
            items={le.map((e) => item(e, e.name, [e.inn, e.taxRegime].filter(Boolean).join(' · ') || '—'))}
            editPanel={canManage && panel(le.filter((e) => e.id === editId).map((e) => ({ ...e, label: e.name }))[0], 'legal_entity',
              <EntityForm submitLabelKey="common.action.save" action={saveLegalEntityAction.bind(null, editId ?? null)} fields={entityFields}
                initial={{ name: le.find((e) => e.id === editId)?.name ?? '', inn: le.find((e) => e.id === editId)?.inn ?? '', taxRegime: le.find((e) => e.id === editId)?.taxRegime ?? '', accountantUserId: le.find((e) => e.id === editId)?.accountantUserId ?? '' }} />) || undefined}
            newForm={newForm(entityFields, saveLegalEntityAction.bind(null, null)) || undefined} />
          <RefBlock title={t('money.refs.block.accounts')} empty={t('money.refs.empty')}
            items={acc.map((a) => item(a, t('money.refs.meta.account', { bank: a.bank, number: a.accountNumber }), leName(a.legalEntityId)))}
            editPanel={canManage && panel(acc.filter((a) => a.id === editId).map((a) => ({ ...a, label: a.accountNumber }))[0], 'bank_account',
              <EntityForm submitLabelKey="common.action.save" action={saveBankAccountAction.bind(null, editId ?? null)} fields={accountFields}
                initial={{ legalEntityId: acc.find((a) => a.id === editId)?.legalEntityId ?? '', bank: acc.find((a) => a.id === editId)?.bank ?? '', accountNumber: acc.find((a) => a.id === editId)?.accountNumber ?? '' }} />) || undefined}
            newForm={newForm(accountFields, saveBankAccountAction.bind(null, null)) || undefined} />
        </>) : (<>
          <RefBlock title={t('money.refs.block.registers')} empty={t('money.refs.empty')}
            items={reg.map((r) => item(r, r.name, t('money.refs.meta.register', { location: locName(r.locationId), entity: leName(r.legalEntityId) })))}
            editPanel={canManage && panel(reg.filter((r) => r.id === editId).map((r) => ({ ...r, label: r.name }))[0], 'cash_register',
              <EntityForm submitLabelKey="common.action.save" action={saveCashRegisterAction.bind(null, editId ?? null)} fields={registerFields}
                initial={{ locationId: reg.find((r) => r.id === editId)?.locationId ?? '', legalEntityId: reg.find((r) => r.id === editId)?.legalEntityId ?? '', name: reg.find((r) => r.id === editId)?.name ?? '', hasCumulativeTotal: reg.find((r) => r.id === editId)?.hasCumulativeTotal ?? true }} />) || undefined}
            newForm={newForm(registerFields, saveCashRegisterAction.bind(null, null)) || undefined} />
          <RefBlock title={t('money.refs.block.terminals')} empty={t('money.refs.empty')}
            items={term.map((x) => item(x, `${locName(x.locationId)} · ${x.reconCode ?? '—'}`, `${leName(x.legalEntityId)} · ${pctMeta(x.pct)}`))}
            editPanel={canManage && panel(term.filter((x) => x.id === editId).map((x) => ({ ...x, label: x.reconCode ?? locName(x.locationId) }))[0], 'terminal',
              <EntityForm submitLabelKey="common.action.save" action={saveTerminalAction.bind(null, editId ?? null)} fields={terminalFields}
                initial={{ locationId: term.find((x) => x.id === editId)?.locationId ?? '', legalEntityId: term.find((x) => x.id === editId)?.legalEntityId ?? '', bankAccountId: term.find((x) => x.id === editId)?.bankAccountId ?? '', reconCode: term.find((x) => x.id === editId)?.reconCode ?? '' }} />) || undefined}
            newForm={newForm(terminalFields, saveTerminalAction.bind(null, null)) || undefined} />
          <RefBlock title={t('money.refs.block.aggregators')} empty={t('money.refs.empty')}
            items={agg.map((x) => item(x, x.name, pctMeta(x.pct)))}
            editPanel={canManage && panel(agg.filter((x) => x.id === editId).map((x) => ({ ...x, label: x.name }))[0], 'aggregator',
              <EntityForm submitLabelKey="common.action.save" action={saveAggregatorAction.bind(null, editId ?? null)} fields={aggregatorFields}
                initial={{ name: agg.find((x) => x.id === editId)?.name ?? '', payeeMatch: agg.find((x) => x.id === editId)?.payeeMatch ?? '' }} />) || undefined}
            newForm={newForm(aggregatorFields, saveAggregatorAction.bind(null, null)) || undefined} />
          {canManage && (
            <section className="space-y-3"><h2 className="text-h2">{t('money.refs.block.rates')}</h2>
              <div className="rounded-card bg-white p-4"><EntityForm submitLabelKey="common.action.save" action={saveRateAction} fields={rateFields} /></div></section>
          )}
        </>)}
      </div>
      </>}
    </Screen>
  );
}
