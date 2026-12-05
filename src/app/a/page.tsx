import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getSettings, listLocations, listProducts } from '@/domain/catalog';
import { listUsers } from '@/domain/identity';
import { DASHBOARD_PRESETS, type DashboardPreset, getAdminDashboard, localDateIn, presetPeriod } from '@/domain/reports';
import { AlertCard } from '@/ui/alerts/AlertCard';
import { DailyChart } from '@/ui/dashboard/Chart';
import { panelHref } from '@/ui/dashboard/links';
import { ProductFilter } from '@/ui/dashboard/ProductFilter';
import { LocationsTable, ProductsTable } from '@/ui/dashboard/Tables';
import { Tiles } from '@/ui/dashboard/Tiles';
import { adminCtx, currentCtx } from '@/ui/identity/server';
import { Screen } from '@/ui/kit/Screen';
import { INPUT, SECONDARY_BUTTON, TONE_CLASSES } from '@/ui/kit/tone';

type Search = { preset?: string; from?: string; to?: string; location?: string; product?: string };
const isPreset = (v: string | undefined): v is DashboardPreset => (DASHBOARD_PRESETS as readonly string[]).includes(v ?? '');

/** Панель админов (§12, история 86): фильтры, «Ждут вашего решения», плитки, точки, товары, график. */
export default async function AdminHome({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await adminCtx();
  if (!ctx) {
    // Главная гл. бухгалтера — заготовка до таска «Навигация» (U-T3): только заголовок роли.
    const viewer = await currentCtx();
    return viewer?.actor.role === 'chief_accountant' ? <Screen titleKey="common.role.chief_accountant">{null}</Screen> : null;
  }
  const sp = await searchParams;
  const t = await getTranslations();
  const settings = await getSettings();
  const preset = isPreset(sp.preset) ? sp.preset : null;
  const period = preset ? presetPeriod(preset, localDateIn(ctx.now, settings.timezone)) : sp.from && sp.to ? { from: sp.from, to: sp.to } : {};
  const [dash, locs, products, users] = await Promise.all([
    getAdminDashboard(ctx, { ...period, locationId: sp.location || null, productId: sp.product || null }),
    listLocations(ctx, {}), listProducts(ctx, { activeOnly: true }), listUsers(ctx, { active: true })]);
  const productList = products.ok ? products.data.map((p) => ({ id: p.id, name: p.name })) : [];
  const employees = (users.ok ? users.data : []).filter((u) => u.role !== 'admin').map((u) => ({ id: u.id, name: `${u.fullName} · ${t(`common.role.${u.role}`)}` }));
  const current = { preset: sp.preset, from: sp.from, to: sp.to, location: sp.location, product: sp.product };
  const shown = dash.ok ? dash.data.period : { from: sp.from ?? '', to: sp.to ?? '' };
  const f = { from: shown.from, to: shown.to, locationId: sp.location || null, productId: sp.product || null };
  const selectedName = productList.find((p) => p.id === sp.product)?.name ?? null;

  return (
    <Screen titleKey="dashboard.title">
      <section aria-label={t('dashboard.filter.period')} className="mb-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          {DASHBOARD_PRESETS.map((p) => (
            <Link key={p} href={panelHref(current, { preset: p, from: null, to: null })} aria-current={preset === p || (!preset && !sp.from && p === 'yesterday') ? 'true' : undefined}
              className={`${SECONDARY_BUTTON} aria-[current=true]:border-gray-900 aria-[current=true]:font-semibold`}>{t(`dashboard.filter.${p}`)}</Link>
          ))}
        </div>
        <form method="get" action="/a" className="grid gap-2 sm:grid-cols-4">
          <label className="block space-y-1 text-base"><span>{t('dashboard.filter.from')}</span>
            <input type="date" name="from" defaultValue={shown.from} className={INPUT} /></label>
          <label className="block space-y-1 text-base"><span>{t('dashboard.filter.to')}</span>
            <input type="date" name="to" defaultValue={shown.to} className={INPUT} /></label>
          <label className="block space-y-1 text-base"><span>{t('dashboard.filter.location')}</span>
            <select name="location" defaultValue={sp.location ?? ''} className={INPUT}>
              <option value="">{t('dashboard.filter.allLocations')}</option>
              {(locs.ok ? locs.data : []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></label>
          {sp.product && <input type="hidden" name="product" value={sp.product} />}
          <button type="submit" className={`${SECONDARY_BUTTON} self-end`}>{t('dashboard.filter.apply')}</button>
        </form>
        <ProductFilter products={productList} selected={selectedName} pickHref={panelHref(current, { product: null })} clearHref={panelHref(current, { product: null })} />
      </section>
      {!dash.ok ? <p role="alert" className={`rounded-xl border p-3 text-base ${TONE_CLASSES.bad}`}>{t(dash.error.messageKey)}</p> : (
        <div className="space-y-6">
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t('dashboard.pending.title')}</h2>
            {dash.data.pending.length === 0 ? <p className="text-base text-gray-600">{t('dashboard.pending.empty')}</p>
              : dash.data.pending.map((a) => <AlertCard key={a.id} alert={a} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} employees={employees} />)}
            {dash.data.tiles.openAlerts > dash.data.pending.length && (
              <Link href="/a/alerts" className="underline">{t('dashboard.pending.all', { count: dash.data.tiles.openAlerts })}</Link>)}
          </section>
          <Tiles tiles={dash.data.tiles} f={f} timeZone={settings.timezone} currencySymbol={settings.currencySymbol} />
          <section className="space-y-2"><h2 className="text-lg font-semibold">{t('dashboard.locations.title')}</h2>
            <LocationsTable rows={dash.data.byLocation} currencySymbol={settings.currencySymbol} /></section>
          <section className="space-y-2"><h2 className="text-lg font-semibold">{t('dashboard.products.title')}</h2>
            <ProductsTable rows={dash.data.byProduct} currencySymbol={settings.currencySymbol}
              hrefFor={(id) => panelHref(current, { product: id })} /></section>
          <section className="space-y-2"><h2 className="text-lg font-semibold">{t('dashboard.chart.title')}</h2>
            <DailyChart days={dash.data.daily} currencySymbol={settings.currencySymbol} /></section>
        </div>
      )}
    </Screen>
  );
}
