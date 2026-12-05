import { getSettings } from '@/domain/catalog';
import type { Ctx } from '@/domain/platform/types';
import { DASHBOARD_PRESETS, type DashboardPreset, getAdminDashboard, localDateIn, presetPeriod } from '@/domain/reports';
import type { PanelFilters } from '@/ui/dashboard/links';

export type PanelSearch = { preset?: string; from?: string; to?: string; location?: string; product?: string };
const isPreset = (v: string | undefined): v is DashboardPreset => (DASHBOARD_PRESETS as readonly string[]).includes(v ?? '');

/** Данные панели по адресу страницы: общие у «Обзора сети» и «Всех показателей» — одно условие, один источник (`getAdminDashboard`). */
export async function loadPanel(ctx: Ctx, sp: PanelSearch) {
  const settings = await getSettings();
  const preset = isPreset(sp.preset) ? sp.preset : null;
  const period = preset ? presetPeriod(preset, localDateIn(ctx.now, settings.timezone)) : sp.from && sp.to ? { from: sp.from, to: sp.to } : {};
  const dash = await getAdminDashboard(ctx, { ...period, locationId: sp.location || null, productId: sp.product || null });
  const shown = dash.ok ? dash.data.period : { from: sp.from ?? '', to: sp.to ?? '' };
  const filters: PanelFilters = { from: shown.from, to: shown.to, locationId: sp.location || null, productId: sp.product || null };
  return { settings, preset, dash, shown, filters };
}
