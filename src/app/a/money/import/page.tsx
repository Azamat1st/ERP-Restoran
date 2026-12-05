import { getTranslations } from 'next-intl/server';
import { can } from '@/domain/identity/permissions';
import { MONEY_IMPORT_KINDS, MONEY_IMPORT_PERMISSION, type MoneyImportKind } from '@/domain/money';
import { currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { ImportRefsForm } from './ImportRefsForm';

const HREF = '/a/money/import';

/** Загрузка справочников денег из Excel: вид (только те, на которые есть право) → шаблон → проверка → запись. */
export default async function MoneyImportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [t, sp] = await Promise.all([getTranslations(), searchParams]);
  const kinds = MONEY_IMPORT_KINDS.filter((k) => can(ctx.actor, MONEY_IMPORT_PERMISSION[k]));
  const picked = typeof sp.kind === 'string' ? sp.kind : '';
  const kind: MoneyImportKind | undefined = kinds.find((k) => k === picked) ?? kinds[0];
  return (
    <Screen titleKey="money.refs.title.import" backHref="/a/money/acquiring"
      tabs={kind ? { items: kinds.map((k) => ({ id: k, href: `${HREF}?kind=${k}`, label: t(`money.refs.import.kind.${k}`) })), activeId: kind } : undefined}>
      {!kind ? <p className="text-body text-ink-muted">{t('money.refs.import.page.nothing')}</p> : (
        <ImportRefsForm key={kind} kind={kind} />
      )}
    </Screen>
  );
}
