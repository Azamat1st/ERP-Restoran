// SQL-фрагменты кассы для чужих отчётов (M.4): выручка считается только по сданным отчётам, один раз и здесь.
import { sql, type SQL } from 'drizzle-orm';
import type { Actor } from '@/domain/platform/types';

const alias = (name: string) => sql.raw(name.replace(/[^a-z0-9_]/gi, ''));

/**
 * Правило книги наличных условием на место (`money_places` по псевдониму) — для списков движений в отчётах (`cash_book`); то же, что у команды
 * `getCashBook`: менеджер кассы читает только свои деньги «на руках», книга кассы точки и главной кассы ему закрыта (снятие он считает вслепую).
 * `undefined` — роль место не сужает: сеть видит все места, управляющего ограничивает область отчёта (своя точка).
 */
export function cashBookPlaceSql(actor: Actor, placeAlias = 'mp'): SQL | undefined {
  return actor.role === 'cash_manager' ? sql`(${alias(placeAlias)}.kind = 'manager_cash' and ${alias(placeAlias)}.user_id = ${actor.userId}::uuid)` : undefined;
}

/** Статус отчёта дня текстом: `draft | submitted | checked | closed` (колонка отчёта по псевдониму). */
export function reportStatusSql(reportAlias = 'cr_dr'): SQL {
  return sql`${alias(reportAlias)}.status`;
}

/**
 * Производная таблица «выручка точки за день» для `FROM`/`JOIN`: колонки `location_id`, `business_date`, `cash`, `card`, `delivery`,
 * `refunds`, `revenue` (= наличные + карта до комиссии + доставка − возвраты, ТЗ:82–83). Берутся отчёты `submitted`, `checked` и
 * `closed`, смены `submitted` и строки действующей ревизии. Внутренние псевдонимы — `cr_`, чтобы не перекрыть внешние.
 */
export function revenueSql(tableAlias = 'rev'): SQL {
  return sql`(
    select cr_dr.location_id, cr_dr.business_date,
      coalesce(sum(cr_sl.amount) filter (where cr_sl.kind = 'revenue_cash'), 0)::bigint as cash,
      coalesce(sum(cr_sl.amount) filter (where cr_sl.kind = 'revenue_card'), 0)::bigint as card,
      coalesce(sum(cr_sl.amount) filter (where cr_sl.kind = 'revenue_delivery'), 0)::bigint as delivery,
      coalesce(sum(cr_sl.amount) filter (where cr_sl.kind = 'refund'), 0)::bigint as refunds,
      (coalesce(sum(cr_sl.amount) filter (where cr_sl.kind in ('revenue_cash', 'revenue_card', 'revenue_delivery')), 0)
        - coalesce(sum(cr_sl.amount) filter (where cr_sl.kind = 'refund'), 0))::bigint as revenue
    from daily_reports cr_dr
    join shifts cr_s on cr_s.report_id = cr_dr.id and cr_s.status = 'submitted'
    join shift_lines cr_sl on cr_sl.shift_id = cr_s.id and cr_sl.revision = cr_s.current_revision
    where ${reportStatusSql('cr_dr')} in ('submitted', 'checked', 'closed')
    group by cr_dr.location_id, cr_dr.business_date
  ) ${alias(tableAlias)}`;
}
