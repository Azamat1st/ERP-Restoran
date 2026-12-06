import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { listIncomeArticles, listLegalEntities } from '@/domain/money';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { articleLabel } from '@/ui/money/articleName';
import { ImportLink } from '@/ui/money/ImportLink';
import { Tag } from '@/ui/kit/Tag';
import { EditSheet, RefBlock } from '@/ui/money/RefBlock';
import { DataTable } from '@/ui/table/DataTable';
import type { TabItem } from '@/ui/kit/tabSplit';
import { saveIncomeArticleAction, setRefActiveAction } from '../actions';

/** «Доходы» сети: справочная часть — статьи прочих доходов и арендаторы. Вкладки «Отчёт» и «Аренда» — отчёты incomes и rent (M-34). */
async function IncomeRefs({ searchParams, tabs }: { searchParams: Promise<Record<string, string | string[] | undefined>>; tabs: readonly TabItem[] }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const canManage = can(ctx.actor, 'money.articles.manage');
  const [articles, locs, entities] = await Promise.all([listIncomeArticles(ctx), listLocations(ctx, {}), listLegalEntities(ctx, { activeOnly: true })]);
  const arts = articles.ok ? articles.data : [];
  const loc = locs.ok ? locs.data : [];
  const name = (a: { systemCode: string | null; name: string }) => articleLabel(t, a);
  const f = (k: string) => `money.refs.f.${k}`;
  const none = { value: '', label: t('money.refs.opt.none') };
  const fields: FormField[] = [
    { name: 'name', labelKey: f('name'), kind: 'text' },
    { name: 'locationId', labelKey: f('locationId'), kind: 'select', options: [none, ...loc.map((l) => ({ value: l.id, label: l.name }))] },
    { name: 'legalEntityId', labelKey: f('legalEntityId'), kind: 'select', options: [none, ...(entities.ok ? entities.data.map((e) => ({ value: e.id, label: e.name })) : [])] },
    { name: 'recurrence', labelKey: f('recurrence'), kind: 'select', options: [{ value: 'none', label: t('money.refs.opt.recurrenceNone') }, { value: 'monthly', label: t('money.refs.opt.recurrenceMonthly') }] },
    { name: 'expectedAmount', labelKey: f('expectedAmount'), kind: 'decimal' }, { name: 'dayOfMonth', labelKey: f('dayOfMonth'), kind: 'decimal' },
    { name: 'isRent', labelKey: f('isRent'), kind: 'checkbox' }, { name: 'tenant', labelKey: f('tenant'), kind: 'text' }, { name: 'premises', labelKey: f('premises'), kind: 'text' },
    { name: 'contractFrom', labelKey: f('contractFrom'), kind: 'text' }, { name: 'contractTo', labelKey: f('contractTo'), kind: 'text' },
  ];
  const editing = arts.find((a) => a.id === editId);
  const closeHref = '/a/money/income';
  return (
    <Screen titleKey="money.refs.title.income" tabs={{ items: tabs, activeId: 'refs' }}>
      {canManage && <ImportLink kind="income_article" />}
      <RefBlock title={t('money.refs.block.incomeArticles')} empty={t('money.refs.empty')}
        items={arts.map((a) => ({
          id: a.id, title: name(a), href: canManage && !a.systemCode ? `${closeHref}?edit=${a.id}` : undefined,
          meta: [a.isRent ? t('money.refs.meta.rent', { tenant: a.tenant ?? '—' }) : null, a.systemCode ? t('money.refs.system') : null].filter(Boolean).join(' · ') || '—',
          tag: a.isActive ? undefined : <Tag tone="neutral">{t('money.refs.inactive')}</Tag>,
        }))}
        editPanel={canManage && editing && !editing.systemCode ? (
          <EditSheet title={`${t('money.refs.edit')}: ${editing.name}`} closeHref={closeHref} closeLabel={t('common.action.cancel')}>
            <EntityForm submitLabelKey="common.action.save" action={saveIncomeArticleAction.bind(null, editing.id)} fields={fields}
              initial={{ name: editing.name, locationId: editing.locationId ?? '', legalEntityId: editing.legalEntityId ?? '', recurrence: editing.recurrence,
                expectedAmount: editing.expectedAmount === null ? '' : String(editing.expectedAmount / 100), dayOfMonth: editing.dayOfMonth === null ? '' : String(editing.dayOfMonth),
                isRent: editing.isRent, tenant: editing.tenant ?? '', premises: editing.premises ?? '', contractFrom: editing.contractFrom ?? '', contractTo: editing.contractTo ?? '' }} />
            <ActionButton labelKey={editing.isActive ? 'money.refs.archive' : 'money.refs.restore'} action={setRefActiveAction.bind(null, 'income_article', editing.id, !editing.isActive)} />
          </EditSheet>) : undefined}
        newForm={canManage ? (
          <details className="rounded-card bg-white p-4"><summary className="min-h-tap cursor-pointer text-body font-semibold">{t('money.refs.new')}</summary>
            <div className="pt-3"><EntityForm submitLabelKey="common.action.save" action={saveIncomeArticleAction.bind(null, null)} fields={fields} /></div></details>) : undefined} />
    </Screen>
  );
}

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

/** «Доходы»: вкладки «Отчёт» (выручка и прочие доходы), «Аренда» (кто заплатил за месяц) и справочная часть — статьи. */
export default async function IncomePage({ searchParams }: { searchParams: Promise<Sp> }) {
  const [sp, t] = await Promise.all([searchParams, getTranslations('incomes.screen')]);
  const tab = one(sp.tab) === 'refs' || one(sp.edit) ? 'refs' : one(sp.tab) === 'rent' ? 'rent' : 'report';
  const tabs: TabItem[] = [{ id: 'report', label: t('report'), href: '/a/money/income' }, { id: 'rent', label: t('rent'), href: '/a/money/income?tab=rent' },
    { id: 'refs', label: t('refs'), href: '/a/money/income?tab=refs' }];
  if (tab === 'refs') return <IncomeRefs searchParams={searchParams} tabs={tabs} />;
  return (
    <Screen titleKey="money.refs.title.income" tabs={{ items: tabs, activeId: tab }}>
      <div data-testid={`income-${tab}`}><DataTable reportId={tab === 'rent' ? 'rent' : 'incomes'} /></div>
    </Screen>
  );
}
