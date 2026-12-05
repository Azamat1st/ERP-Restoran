// Панель админов (§12 «Панель»): типы и чистые помощники периода. Без базы — безопасно для браузера.
import type { AlertView } from '@/domain/alerts/types';
import type { BaseUnit, Id, LocalDate, Money, Qty } from '@/domain/platform/types';

/** Фильтры панели: период (по умолчанию — вчера по поясу бизнеса), точка (все), товар (все). */
export type DashboardFilters = { from?: LocalDate; to?: LocalDate; locationId?: Id | null; productId?: Id | null };

export type DashboardTiles = {
  receivedValue: Money; receiptsCount: number; shortageValue: Money; surplusValue: Money;
  priceGrowthCount: number; priceGrowthMaxPct: number | null; openAlerts: number; oldestOpenMinutes: number | null;
  inTransit: number; overdue: number; writtenOffValue: Money; withoutTask: number; withoutReceipt: number; photoFlagged: number;
  unsignedShipments: number; byAdmin: number };

export type DashboardLocationRow = { locationId: Id; name: string; receivedValue: Money; shippedValue: Money; shortageValue: Money;
  surplusValue: Money; writtenOffValue: Money; overdue: number; openAlerts: number; red: boolean };

/** Строка «Товары за период»; поля, которых нет у источника, — null. */
export type DashboardProductRow = { productId: Id; name: string; unit: BaseUnit | null; receivedQty: Qty; receivedValue: Money;
  shortageQty: Qty | null; shortageValue: Money; surplusValue: Money | null; priceGrowthMaxPct: number | null; lastPrice: Money | null };

export type DashboardDay = { date: LocalDate; receivedValue: Money; shortageValue: Money };

export type Dashboard = {
  period: { from: LocalDate; to: LocalDate };
  tiles: DashboardTiles;
  /** «Ждут вашего решения»: открытые и ждущие объяснения, старые сверху. */
  pending: AlertView[];
  byLocation: DashboardLocationRow[];
  /** 10 товаров с наибольшим минусом. */
  byProduct: DashboardProductRow[];
  /** 30 дней до конца периода. */
  daily: DashboardDay[];
};

export const DASHBOARD_PRESETS = ['today', 'yesterday', '7d', '30d', 'month'] as const;
export type DashboardPreset = (typeof DASHBOARD_PRESETS)[number];
export const DASHBOARD_DAYS = 30;
export const DASHBOARD_TOP_PRODUCTS = 10;

/** Календарная дата момента в поясе бизнеса. */
export const localDateIn = (d: Date, timeZone: string): LocalDate => new Intl.DateTimeFormat('en-CA', { timeZone }).format(d);

/** Сдвиг календарной даты на n дней (арифметика по UTC — без перехода часов). */
export function addDays(date: LocalDate, n: number): LocalDate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Быстрые периоды панели: «Сегодня / Вчера / 7 дней / 30 дней / Месяц» (месяц — с первого числа по сегодня). */
export function presetPeriod(preset: DashboardPreset, today: LocalDate): { from: LocalDate; to: LocalDate } {
  switch (preset) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y }; }
    case '7d': return { from: addDays(today, -6), to: today };
    case '30d': return { from: addDays(today, -(DASHBOARD_DAYS - 1)), to: today };
    case 'month': return { from: `${today.slice(0, 8)}01`, to: today };
  }
}
