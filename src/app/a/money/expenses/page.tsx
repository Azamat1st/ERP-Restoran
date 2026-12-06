import { getTranslations } from 'next-intl/server';
import { listLocations } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { listExpenseArticles, listExpenseTemplates } from '@/domain/money';
import { ActionButton, EntityForm, type FormField } from '@/ui/identity/EntityForm';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { articleLabel } from '@/ui/money/articleName';
import { ImportLink } from '@/ui/money/ImportLink';
import { Tag } from '@/ui/kit/Tag';
import { EditSheet, RefBlock } from '@/ui/money/RefBlock';
import { DataTable } from '@/ui/table/DataTable';
import type { TabItem } from '@/ui/kit/tabSplit';
import { GeneralShares } from './GeneralShares';
import { saveExpenseArticleAction, saveTemplateAction, setRefActiveAction } from '../actions';

type Sp = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);

/** «Расходы» сети: справочная часть — статьи (подкатегория, «общий», порог фото) и шаблоны расходов точек. Вкладки «Отчёт» и «Общие по точкам» — отчёт expenses и доли выручки (M-36, M-38). */
async function ExpensesRefs({ searchParams, tabs }: { searchParams: Promise<Sp>; tabs: readonly TabItem[] }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const editId = one(sp.edit);
  const canManage = can(ctx.actor, 'money.articles.manage');
  const [articles, templates, locs] = await Promise.all([listExpenseArticles(ctx), listExpenseTemplates(ctx, {}), listLocations(ctx, {})]);
  const arts = articles.ok ? articles.data : [];
  const tpls = templates.ok ? templates.data : [];
  const loc = locs.ok ? locs.data : [];
  const artName = (a: { systemCode: string | null; name: string }) => articleLabel(t, a);
  const f = (k: string) => `money.refs.f.${k}`;
  const articleFields: FormField[] = [
    { name: 'name', labelKey: f('name'), kind: 'text' },
    { name: 'parentId', labelKey: f('parentId'), kind: 'select', options: [{ value: '', label: t('money.refs.opt.none') }, ...arts.filter((a) => !a.parentId && a.isActive).map((a) => ({ value: a.id, label: artName(a) }))] },
    { name: 'isGeneral', labelKey: f('isGeneral'), kind: 'checkbox' }, { name: 'receiptPhotoMin', labelKey: f('receiptPhotoMin'), kind: 'decimal' },
  ];
  const tplFields: FormField[] = [
    { name: 'locationId', labelKey: f('locationId'), kind: 'select', options: loc.map((l) => ({ value: l.id, label: l.name })) },
    { name: 'articleId', labelKey: f('articleId'), kind: 'select', options: arts.filter((a) => a.isActive).map((a) => ({ value: a.id, label: artName(a) })) },
    { name: 'label', labelKey: f('label'), kind: 'text' },
  ];
  const editing = arts.find((a) => a.id === editId);
  const editingTpl = tpls.find((x) => x.id === editId);
  const closeHref = '/a/money/expenses';
  const inactive = <Tag tone="neutral">{t('money.refs.inactive')}</Tag>;
  const fold = (fields: FormField[], action: React.ComponentProps<typeof EntityForm>['action']) => (
    <details className="rounded-card bg-white p-4"><summary className="min-h-tap cursor-pointer text-body font-semibold">{t('money.refs.new')}</summary>
      <div className="pt-3"><EntityForm submitLabelKey="common.action.save" action={action} fields={fields} /></div></details>
  );
  return (
    <Screen titleKey="money.refs.title.expenses" tabs={{ items: tabs, activeId: 'refs' }}>
      {canManage && <ImportLink kind="expense_article" />}
      <div className="space-y-6">
        <RefBlock title={t('money.refs.block.expenseArticles')} empty={t('money.refs.empty')}
          items={arts.map((a) => ({
            id: a.id, title: artName(a), href: canManage && !a.systemCode ? `${closeHref}?edit=${a.id}` : undefined,
            meta: [a.parentId ? arts.find((p) => p.id === a.parentId)?.name : null, a.isGeneral ? t('money.refs.meta.general') : null, a.systemCode ? t('money.refs.system') : null].filter(Boolean).join(' · ') || '—',
            tag: a.isActive ? undefined : inactive,
          }))}
          editPanel={canManage && editing && !editing.systemCode ? (
            <EditSheet title={`${t('money.refs.edit')}: ${editing.name}`} closeHref={closeHref} closeLabel={t('common.action.cancel')}>
              <EntityForm submitLabelKey="common.action.save" action={saveExpenseArticleAction.bind(null, editing.id)} fields={articleFields}
                initial={{ name: editing.name, parentId: editing.parentId ?? '', isGeneral: editing.isGeneral, receiptPhotoMin: editing.receiptPhotoMin === null ? '' : String(editing.receiptPhotoMin / 100) }} />
              <ActionButton labelKey={editing.isActive ? 'money.refs.archive' : 'money.refs.restore'} action={setRefActiveAction.bind(null, 'expense_article', editing.id, !editing.isActive)} />
            </EditSheet>) : undefined}
          newForm={canManage ? fold(articleFields, saveExpenseArticleAction.bind(null, null)) : undefined} />
        <RefBlock title={t('money.refs.block.templates')} empty={t('money.refs.empty')}
          items={tpls.map((x) => ({ id: x.id, title: x.label, meta: `${loc.find((l) => l.id === x.locationId)?.name ?? '—'} · ${artName(arts.find((a) => a.id === x.articleId) ?? { systemCode: null, name: '—' })}`,
            href: canManage ? `${closeHref}?edit=${x.id}` : undefined, tag: x.isActive ? undefined : inactive }))}
          editPanel={canManage && editingTpl ? (
            <EditSheet title={`${t('money.refs.edit')}: ${editingTpl.label}`} closeHref={closeHref} closeLabel={t('common.action.cancel')}>
              <EntityForm submitLabelKey="common.action.save" action={saveTemplateAction.bind(null, editingTpl.id)} fields={tplFields}
                initial={{ locationId: editingTpl.locationId, articleId: editingTpl.articleId, label: editingTpl.label }} />
              <ActionButton labelKey={editingTpl.isActive ? 'money.refs.archive' : 'money.refs.restore'} action={setRefActiveAction.bind(null, 'expense_template', editingTpl.id, !editingTpl.isActive)} />
            </EditSheet>) : undefined}
          newForm={canManage ? fold(tplFields, saveTemplateAction.bind(null, null)) : undefined} />
      </div>
    </Screen>
  );
}

/** «Расходы»: вкладки «Отчёт» (все расходы из всех источников), «Общие по точкам» (доли выручки месяца) и «Статьи и шаблоны». */
export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const [sp, t] = await Promise.all([searchParams, getTranslations('incomes.screen')]);
  const tab = one(sp.tab) === 'refs' || one(sp.edit) ? 'refs' : one(sp.tab) === 'shares' ? 'shares' : 'report';
  const tabs: TabItem[] = [{ id: 'report', label: t('report'), href: '/a/money/expenses' }, { id: 'shares', label: t('shares'), href: '/a/money/expenses?tab=shares' },
    { id: 'refs', label: t('refs'), href: '/a/money/expenses?tab=refs' }];
  if (tab === 'refs') return <ExpensesRefs searchParams={searchParams} tabs={tabs} />;
  return (
    <Screen titleKey="money.refs.title.expenses" tabs={{ items: tabs, activeId: tab }}>
      {tab === 'shares' ? <GeneralShares month={one(sp.month)} /> : <div data-testid="expenses-report"><DataTable reportId="expenses" /></div>}
    </Screen>
  );
}
