import { getLocale, getTranslations } from 'next-intl/server';
import { getLocationHome } from '@/domain/movement';
import type { Locale } from '@/domain/platform/types';
import { listRecipes } from '@/domain/production';
import { formatQty } from '@/i18n/format';
import { currentCtx } from '@/ui/identity/server';
import { EmptyState } from '@/ui/kit/EmptyState';
import { NoAccess } from '@/ui/kit/NoAccess';
import { Screen } from '@/ui/kit/Screen';

/** Рецепты цеха (история 11): только просмотр — что выпускаем, на какой выход и из чего. Правит учредитель в справочнике. */
export default async function RecipesPage() {
  const ctx = await currentCtx();
  if (!ctx) return null;
  const [home, recipes, t, tu, locale] = await Promise.all([getLocationHome(ctx), listRecipes(ctx, { activeOnly: true }),
    getTranslations('production'), getTranslations('common.unit'), getLocale() as Promise<Locale>]);
  if (!home.ok || home.data.location.type !== 'cex' || home.data.location.cexKind !== 'production' || !recipes.ok) return <NoAccess />;
  const num = (v: number) => formatQty(v, locale);
  return (
    <Screen titleKey="production.recipes.title" backHref="/l">
      <p className="mb-4 text-small text-ink-muted">{t('recipes.readOnly')}</p>
      {recipes.data.length === 0 ? <EmptyState titleKey="production.run.empty" /> : (
        <ul className="space-y-3" data-testid="recipes-list">
          {recipes.data.map((r) => (
            <li key={r.id} className="space-y-2 rounded-card border border-line bg-white p-4">
              <p className="text-h2 font-semibold">{r.productName}</p>
              <p className="text-small text-ink-muted">{t('recipes.yield', { qty: num(r.outputQty), unit: tu(r.unit) })}</p>
              <ul className="space-y-1">
                {r.lines.map((l) => (
                  <li key={l.productId} className="flex justify-between gap-3 text-body">
                    <span className="min-w-0">{l.productName}</span>
                    <span className="shrink-0 tabular-nums">{num(l.qty)} {tu(l.unit)}</span>
                  </li>
                ))}
              </ul>
              {r.note && <p className="text-small text-ink-muted">{r.note}</p>}
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
