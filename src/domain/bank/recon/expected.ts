// Что ожидается за неделю по отчётам дня: движения денег «в пути» терминала, агрегатора или инкассации точки.
// Комиссия — как её записала смена по ставке справочника на дату смены; здесь она не пересчитывается.
import { sql } from 'drizzle-orm';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';
import { weekEndOf } from './week';

export type ReconSubject = { kind: 'terminal' | 'aggregator'; refId: Id } | { kind: 'encashment'; locationId: Id };
export type Expected = { gross: number; commission: number };

/** Брутто (карта, доставка, возвраты; у инкассации — выдано из кассы точки) и комиссия за неделю, копейки. */
export async function expectedFor(tx: Tx, subject: ReconSubject, weekStart: string): Promise<Expected> {
  const placeKind = subject.kind === 'terminal' ? 'transit_terminal' : subject.kind === 'aggregator' ? 'transit_aggregator' : 'transit_encashment';
  const owner = subject.kind === 'encashment' ? sql`p.location_id = ${subject.locationId}` : sql`p.ref_id = ${subject.refId}`;
  const grossFlows = subject.kind === 'encashment' ? sql`m.flow = 'transfer' and m.amount_delta > 0 and m.reverses_id is null
    and not exists (select 1 from money_movements r where r.reverses_id = m.id)` : sql`m.flow in ('revenue_card', 'revenue_delivery', 'refund')`;
  const rows = await tx.execute(sql`select coalesce(sum(m.amount_delta) filter (where ${grossFlows}), 0)::bigint as gross,
      coalesce(sum(-m.amount_delta) filter (where m.flow = 'commission'), 0)::bigint as commission
    from money_movements m join money_places p on p.id = m.place_id
    where p.kind = ${placeKind} and ${owner} and m.business_date between ${weekStart}::date and ${weekEndOf(weekStart)}::date`);
  const row = rows.rows[0] as { gross: string; commission: string };
  return { gross: Number(row.gross), commission: Number(row.commission) };
}
