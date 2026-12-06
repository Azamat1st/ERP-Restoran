// SQL экрана учредителей. Выручка — только `revenueSql` кассы (сданные отчёты), день и пояс — общие правила; здесь копий нет.
import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { revenueSql } from '@/domain/cash/sql';
import type { Id, LocalDate, Money } from '@/domain/platform/types';

export { monthPlans } from '../revenuePlan';

type Rows = Record<string, unknown>[];
const run = async (q: ReturnType<typeof sql>): Promise<Rows> => (await getDb().execute(q)).rows as Rows;
const ids = (list: readonly Id[]) => sql.join(list.map((id) => sql`${id}::uuid`), sql`, `);

export type RevenueRow = { locationId: Id; date: LocalDate; revenue: Money };
export type PointRow = { id: Id; name: string; type: string };

/** Выручка точек по дням; `locationIds = null` — все, пустой список — ничего. */
export async function revenueRows(p: { from: LocalDate; to: LocalDate; locationIds: readonly Id[] | null }): Promise<RevenueRow[]> {
  if (p.locationIds && p.locationIds.length === 0) return [];
  const only = p.locationIds ? sql`AND rev.location_id IN (${ids(p.locationIds)})` : sql``;
  const rows = await run(sql`SELECT rev.location_id, rev.business_date::text AS day, rev.revenue FROM ${revenueSql('rev')}
    WHERE rev.business_date >= ${p.from}::date AND rev.business_date <= ${p.to}::date ${only}`);
  return rows.map((r) => ({ locationId: String(r.location_id), date: String(r.day), revenue: Number(r.revenue) }));
}

/** Рабочие точки с выручкой: активные рестораны и Маркет. */
export async function salesPoints(locationIds: readonly Id[] | null): Promise<PointRow[]> {
  if (locationIds && locationIds.length === 0) return [];
  const only = locationIds ? sql`AND l.id IN (${ids(locationIds)})` : sql``;
  const rows = await run(sql`SELECT l.id, l.name, l.type FROM locations l WHERE l.is_active AND l.type IN ('restaurant', 'market') ${only} ORDER BY l.name, l.id`);
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), type: String(r.type) }));
}

/** Точки ИП (`location_legal_entities`). */
export async function locationsOfEntity(legalEntityId: Id): Promise<Id[]> {
  const rows = await run(sql`SELECT location_id FROM location_legal_entities WHERE legal_entity_id = ${legalEntityId}::uuid`);
  return rows.map((r) => String(r.location_id));
}

/** Статусы отчётов дня точек: точка → статус. */
export async function reportStatuses(date: LocalDate): Promise<Map<Id, string>> {
  const rows = await run(sql`SELECT location_id, status FROM daily_reports WHERE business_date = ${date}::date`);
  return new Map(rows.map((r) => [String(r.location_id), String(r.status)]));
}

/** Конец периода последней загруженной выписки; null — выписок нет. */
export async function lastStatementDate(): Promise<LocalDate | null> {
  const rows = await run(sql`SELECT max(period_to) AS d FROM bank_statements`);
  return rows[0]?.d ? String(rows[0].d) : null;
}
