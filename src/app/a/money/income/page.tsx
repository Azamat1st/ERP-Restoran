import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { listIncomeArticles, listLegalEntities } from '@/domain/money';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { ImportLink } from '@/ui/money/ImportLink';
import { Tag } from '@/ui/kit/Tag';
import { EditSheet, RefBlock } from '@/ui/money/RefBlock';
import { saveIncomeArticleAction, setRefActiveAction } from '../actions';

/** «Доходы» сети: справочная часть — статьи прочих доходов и арендаторы. Отчёт доходов — таск 25. */
export default async function IncomeRefsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = typeof sp.edit === 'string' ? sp.edit : undefined;
  const canManage = can(ctx.actor, 'money.articles.manage');
  const [articles, locs, entities] = await Promise.all([listIncomeArticles(ctx), listLocations(ctx, {}), listLegalEntities(ctx, { activeOnly: true })]);
  const arts = articles.ok ? articles.data : [];
  const loc = locs.ok ? locs.data : [];
  const name = (a: { systemCode: string | null; name: string }) => (a.systemCode ? t(`money.refs.systemName.${a.systemCode}`) : a.name);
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
    <Screen titleKey="money.refs.title.income">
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
