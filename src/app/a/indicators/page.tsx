import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { listLocations, listProducts } from '@/domain/catalog';
import { listRequestEntities } from '@/domain/payables';
import { DASHBOARD_PRESETS } from '@/domain/reports';
import { FoundersIndicators } from '@/ui/dashboard/founders/FoundersIndicators';
import { DailyChart } from '@/ui/dashboard/Chart';
import { panelHref } from '@/ui/dashboard/links';
import { ProductFilter } from '@/ui/dashboard/ProductFilter';
import { LocationsTable, ProductsTable } from '@/ui/dashboard/Tables';
import { Tiles } from '@/ui/dashboard/Tiles';
import { adminCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { INPUT, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';
import { loadPanel, type PanelSearch } from '../panel';

/**
 * «Все показатели» (С3, R18i): товарная панель первого круга целиком — период и фильтры, все плитки `tile-*`, точки, товары, график.
 * Здесь же остаётся всё, что не поместилось в четыре итога «Обзора сети».
 */
export default async function IndicatorsPage({ searchParams }: { searchParams: Promise<PanelSearch & { legal?: string }> }) {
  const ctx = await adminCtx();
  if (!ctx) return null;
  const sp = await searchParams;
  const t = await getTranslations();
  const [{ settings, preset, dash, shown, filters }, locs, products, entities, tf] = await Promise.all([
    loadPanel(ctx, sp), listLocations(ctx, {}), listProducts(ctx, { activeOnly: true }), listRequestEntities(ctx), getTranslations('foundersBoard.ind')]);
  const productList = products.ok ? products.data.map((p) => ({ id: p.id, name: p.name })) : [];
  const current = { preset: sp.preset, from: sp.from, to: sp.to, location: sp.location, product: sp.product };
  const selectedName = productList.find((p) => p.id === sp.product)?.name ?? null;
  const hrefOf = (patch: Record<string, string | null>) => panelHref(current, patch, '/a/indicators');
  const pill = 'inline-flex min-h-tap items-center rounded-pill bg-white px-4 text-small font-semibold text-ink aria-[current=true]:bg-black aria-[current=true]:text-white';

  return (
    <Screen titleKey="overview.indicators" backHref="/a">
      <section aria-label={t('dashboard.filter.period')} className="mb-4 flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {DASHBOARD_PRESETS.map((p) => (
            <Link key={p} href={hrefOf({ preset: p, from: null, to: null })} className={pill}
              aria-current={preset === p || (!preset && !sp.from && p === 'yesterday') ? 'true' : undefined}>{t(`dashboard.filter.${p}`)}</Link>
          ))}
        </div>
        <form method="get" action="/a/indicators" className="grid gap-2 sm:grid-cols-4">
          <label className="block space-y-1 text-body"><span>{t('dashboard.filter.from')}</span>
            <input type="date" name="from" defaultValue={shown.from} className={INPUT} /></label>
          <label className="block space-y-1 text-body"><span>{t('dashboard.filter.to')}</span>
            <input type="date" name="to" defaultValue={shown.to} className={INPUT} /></label>
          <label className="block space-y-1 text-body"><span>{t('dashboard.filter.location')}</span>
            <select name="location" defaultValue={sp.location ?? ''} className={INPUT}>
              <option value="">{t('dashboard.filter.allLocations')}</option>
              {(locs.ok ? locs.data : []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></label>
          {entities.ok && entities.data.length > 0 && (
            <label className="block space-y-1 text-body"><span>{tf('scope')}</span>
              <select name="legal" defaultValue={sp.legal ?? ''} className={INPUT}>
                <option value="">{tf('allEntities')}</option>
                {entities.data.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select></label>)}
          {sp.product && <input type="hidden" name="product" value={sp.product} />}
          <button type="submit" className={`${SECONDARY_BUTTON} self-end`}>{t('dashboard.filter.apply')}</button>
        </form>
        <ProductFilter products={productList} selected={selectedName} pickHref={hrefOf({ product: null })} clearHref={hrefOf({ product: null })} />
      </section>
      <div className="mb-6"><FoundersIndicators ctx={ctx} legalEntityId={sp.legal || null} locationId={sp.location || null} /></div>
      <h2 className="mb-3 text-h2 font-semibold">{tf('goods')}</h2>
      {!dash.ok ? <p role="alert" className={`rounded-card border p-4 text-body ${TONE_CLASSES.bad}`}>{t(dash.error.messageKey)}</p> : (
        <div className="flex flex-col gap-6">
          <Tiles tiles={dash.data.tiles} f={filters} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} />
          <section className="flex flex-col gap-2"><h2 className="text-h2 font-semibold">{t('dashboard.locations.title')}</h2>
            <LocationsTable rows={dash.data.byLocation} currencySymbol={settings.currencySymbol} /></section>
          <section className="flex flex-col gap-2"><h2 className="text-h2 font-semibold">{t('dashboard.products.title')}</h2>
            <ProductsTable rows={dash.data.byProduct} currencySymbol={settings.currencySymbol} hrefFor={(id) => hrefOf({ product: id })} /></section>
          <section className="flex flex-col gap-2"><h2 className="text-h2 font-semibold">{t('dashboard.chart.title')}</h2>
            <DailyChart days={dash.data.daily} currencySymbol={settings.currencySymbol} /></section>
        </div>
      )}
    </Screen>
  );
}
