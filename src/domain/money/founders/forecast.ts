// Прогноз денег точки на 7 / 14 / 30 дней (R50, часть D+E §6): деньги точки сейчас и её открытые плановые платежи — без будущей выручки,
// как определяет заказчик. Общесетевые платежи в прогноз не входят и отдаются рядом отдельным списком.
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { legalEntities, locationLegalEntities, moneyPlaces, plannedPayments, type PlannedPaymentDirection } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { businessDateOf } from '../docs';
import { moneyBalanceSql } from '../flow';
import { activeLocation, addDays, plannedRows, type PlannedPaymentRow } from './planned';

export const FORECAST_DAYS = [7, 14, 30] as const;
export type ForecastDays = (typeof FORECAST_DAYS)[number];
export type ForecastEvent = { title: string; direction: PlannedPaymentDirection; amount: Money };
/** Остаток на конец дня — накопленный от денег точки сейчас. */
export type ForecastDay = { date: string; balance: Money; events: ForecastEvent[] };
export type ForecastAccount = { legalEntityId: Id; legalEntity: string; balance: Money };
export type ForecastStart = { till: Money; encashment: Money; accounts: ForecastAccount[]; total: Money };
/** Первый день с остатком < 0: сколько не хватает и на каком платеже; `title: null` — денег не хватает уже сейчас. */
export type ForecastShortfall = { date: string; amount: Money; title: string | null };
export type PointForecast = { today: string; days: ForecastDays; location: { id: Id; name: string }; start: ForecastStart; series: ForecastDay[];
  shortfall: ForecastShortfall | null; network: PlannedPaymentRow[] };

const schema = z.object({
  locationId: z.uuid('errors.field.invalid'),
  days: z.number().refine((d) => (FORECAST_DAYS as readonly number[]).includes(d), 'errors.field.invalid'),
});

/** Деньги точки сейчас: касса и инкассация в пути этой точки (область управляющего в «Где деньги») и счета ИП, у которых эта точка — единственная. */
async function startOf(tx: Tx, locationId: Id, at: Date): Promise<ForecastStart> {
  const soleEntities = tx.select({ id: locationLegalEntities.legalEntityId }).from(locationLegalEntities).groupBy(locationLegalEntities.legalEntityId)
    .having(sql`count(*) = 1 and bool_and(${locationLegalEntities.locationId} = ${locationId})`);
  const rows = await tx.select({ kind: moneyPlaces.kind, legalEntityId: moneyPlaces.legalEntityId, legalEntity: legalEntities.name,
    balance: sql<string>`${moneyBalanceSql(sql`${moneyPlaces.id}`, sql`${at}::timestamptz`)}` })
    .from(moneyPlaces).leftJoin(legalEntities, eq(legalEntities.id, moneyPlaces.legalEntityId))
    .where(or(and(inArray(moneyPlaces.kind, ['point_till', 'transit_encashment']), eq(moneyPlaces.locationId, locationId)),
      and(eq(moneyPlaces.kind, 'bank_account'), inArray(moneyPlaces.legalEntityId, soleEntities))))
    .orderBy(legalEntities.name, moneyPlaces.id);
  const sumOf = (kind: string) => rows.filter((r) => r.kind === kind).reduce((s, r) => s + Number(r.balance), 0);
  const accounts = rows.filter((r) => r.kind === 'bank_account' && r.legalEntityId).reduce<ForecastAccount[]>((list, r) => {
    const prior = list.find((a) => a.legalEntityId === r.legalEntityId);
    return prior ? list.map((a) => (a === prior ? { ...a, balance: a.balance + Number(r.balance) } : a))
      : [...list, { legalEntityId: r.legalEntityId as Id, legalEntity: r.legalEntity ?? '', balance: Number(r.balance) }];
  }, []);
  const till = sumOf('point_till');
  const encashment = sumOf('transit_encashment');
  return { till, encashment, accounts, total: till + encashment + accounts.reduce((s, a) => s + a.balance, 0) };
}

/** Остаток по дням: просроченные ложатся на сегодня; внутри дня сначала поступления, потом платежи — нехватку отмечает платёж, на котором остаток ушёл ниже нуля. */
function project(a: { today: string; days: number; start: Money; rows: PlannedPaymentRow[] }): { series: ForecastDay[]; shortfall: ForecastShortfall | null } {
  let balance = a.start;
  let shortfall: ForecastShortfall | null = a.start < 0 ? { date: a.today, amount: -a.start, title: null } : null;
  const series = Array.from({ length: a.days }, (_, i): ForecastDay => {
    const date = addDays(a.today, i);
    const day = a.rows.filter((r) => (r.dueDate < a.today ? a.today : r.dueDate) === date);
    let running = balance + day.filter((r) => r.direction === 'in').reduce((s, r) => s + r.amount, 0);
    let crossing: string | null = null;
    for (const r of day.filter((x) => x.direction === 'out')) {
      running -= r.amount;
      if (running < 0 && crossing === null) crossing = r.title;
    }
    balance = running;
    if (!shortfall && balance < 0) shortfall = { date, amount: -balance, title: crossing };
    return { date, balance, events: day.map((r) => ({ title: r.title, direction: r.direction, amount: r.amount })) };
  });
  return { series, shortfall };
}

/** Право — `debts.pay` (как у плановых платежей). `days` — 7, 14 или 30; неизвестная или неактивная точка — NOT_FOUND. */
export async function getPointForecast(ctx: Ctx, input: { locationId: Id; days: ForecastDays }): Promise<Result<PointForecast>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'debts.pay')) return err('FORBIDDEN');
  const { locationId } = parsed.data;
  const days = parsed.data.days as ForecastDays;
  return withTx(async (tx) => {
    const location = await activeLocation(tx, locationId);
    if (!location) return err('NOT_FOUND', 'founders.err.locationNotFound');
    const today = await businessDateOf(tx, ctx.now);
    const rows = await plannedRows(tx, { today, windowEnd: addDays(today, days - 1),
      where: and(eq(plannedPayments.status, 'open'), or(eq(plannedPayments.locationId, locationId), isNull(plannedPayments.locationId))) });
    const start = await startOf(tx, locationId, ctx.now);
    const { series, shortfall } = project({ today, days, start: start.total, rows: rows.filter((r) => r.locationId === locationId) });
    return ok({ today, days, location, start, series, shortfall, network: rows.filter((r) => r.locationId === null) });
  });
}
