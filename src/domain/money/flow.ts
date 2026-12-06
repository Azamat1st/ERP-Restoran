// Правило видов движения денег (M.3.3): одна таблица решает знак, допустимые места, ДДС и ОПиУ каждого вида.
// Ни один отчёт не перечисляет виды сам: «расход ≠ перемещение» (ТЗ:430) проверяется одним тестом на эту таблицу.
import { sql, type SQL } from 'drizzle-orm';
import type { Money } from '@/domain/platform/types';
import { MONEY_PLACE_KINDS, type DdsSection, type MoneyFlow, type MoneyPlaceKind, type PnlSection } from './types';

export type FlowRule = {
  /** Знак изменения места: 1 — приход, −1 — расход, 0 — любой (пары перемещения, начальный остаток, корректировка). */
  sign: 1 | -1 | 0;
  /** Виды мест, на которые вид может писать; пусто — вид без места. */
  places: readonly MoneyPlaceKind[];
  /** Раздел ДДС; null — внутреннее движение, в итог не входит. */
  dds: DdsSection | null;
  /** Раздел ОПиУ и знак: значение = sign × amount_delta; null — в ОПиУ не входит. */
  pnl: { section: PnlSection; sign: 1 | -1 } | null;
  /** Строки вида одного вызова обязаны давать в сумме ноль: перемещение не меняет итог. */
  balanced?: true;
  /** Нужна статья расходов. */
  needsArticle?: true;
};

const ANY_PLACE = MONEY_PLACE_KINDS;
const TILL_TRANSIT = ['point_till', 'transit_terminal', 'transit_aggregator'] as const;
const CASH_LIKE = ['point_till', 'main_cash', 'bank_account'] as const;

export const MONEY_FLOW_RULE: Readonly<Record<MoneyFlow, FlowRule>> = {
  revenue_cash: { sign: 1, places: ['point_till'], dds: 'receipts_sales', pnl: { section: 'revenue', sign: 1 } },
  revenue_card: { sign: 1, places: ['transit_terminal'], dds: 'receipts_sales', pnl: { section: 'revenue', sign: 1 } },
  revenue_delivery: { sign: 1, places: ['transit_aggregator'], dds: 'receipts_sales', pnl: { section: 'revenue', sign: 1 } },
  // возврат покупателю: деньги уходят (−), выручка уменьшается — значение ОПиУ тоже отрицательное
  refund: { sign: -1, places: TILL_TRANSIT, dds: 'refunds', pnl: { section: 'revenue', sign: 1 } },
  // комиссия списывается «в пути»: деньги со счёта не уходили (ДДС нет), расход есть
  commission: { sign: -1, places: ['transit_terminal', 'transit_aggregator'], dds: null, pnl: { section: 'expense', sign: -1 } },
  expense: { sign: -1, places: ['point_till', 'manager_cash', 'main_cash', 'bank_account', 'advance'], dds: 'payments_expenses',
    pnl: { section: 'expense', sign: -1 }, needsArticle: true },
  other_income: { sign: 1, places: CASH_LIKE, dds: 'receipts_other', pnl: { section: 'other_income', sign: 1 } },
  cash_surplus: { sign: 1, places: ['point_till'], dds: 'receipts_other', pnl: { section: 'other_income', sign: 1 } },
  shortage_pending: { sign: -1, places: ['point_till'], dds: null, pnl: null },
  // решение по недостаче: места нет, расход признаётся здесь (значение отрицательное, как у любого расхода)
  shortage_write_off: { sign: -1, places: [], dds: null, pnl: { section: 'expense', sign: -1 } },
  transfer: { sign: 0, places: ANY_PLACE, dds: null, pnl: null, balanced: true },
  advance_issue: { sign: 0, places: ['main_cash', 'bank_account', 'advance'], dds: null, pnl: null, balanced: true },
  advance_return: { sign: 0, places: ['main_cash', 'bank_account', 'advance'], dds: null, pnl: null, balanced: true },
  goods_payment: { sign: -1, places: ['advance', 'bank_account', 'main_cash'], dds: 'payments_suppliers', pnl: null },
  debt_payment: { sign: -1, places: ['advance', 'bank_account', 'main_cash'], dds: 'payments_suppliers', pnl: null },
  salary_advance: { sign: -1, places: CASH_LIKE, dds: 'payments_staff', pnl: null },
  salary_payout: { sign: -1, places: CASH_LIKE, dds: 'payments_staff', pnl: null },
  founder_payout: { sign: -1, places: ANY_PLACE, dds: 'payments_founders', pnl: null },
  founder_deposit: { sign: 1, places: ANY_PLACE, dds: 'receipts_founders', pnl: null },
  tax_payroll: { sign: -1, places: ['bank_account'], dds: 'payments_taxes', pnl: null },
  tax_other: { sign: -1, places: ['bank_account'], dds: 'payments_taxes', pnl: { section: 'expense', sign: -1 } },
  bank_fee: { sign: -1, places: ['bank_account'], dds: 'payments_bank_fees', pnl: { section: 'expense', sign: -1 } },
  salom_payment: { sign: 1, places: ['bank_account'], dds: 'receipts_other', pnl: null },
  opening: { sign: 0, places: ANY_PLACE, dds: 'opening', pnl: null },
  // корректировка без вида: только остаток места; корректировка «по исходному виду» пишется самим исходным видом
  correction: { sign: 0, places: ANY_PLACE, dds: 'correction', pnl: null },
};

/** Деньги, где отрицательный остаток запрещён: наличные не бывают отрицательными (M.3.3). */
export const NO_NEGATIVE_PLACES: readonly MoneyPlaceKind[] = ['main_cash', 'manager_cash'];
/** Места, где уход в минус законен без предупреждения: перерасход подотчёта, ранняя комиссия «в пути». */
export const FREE_NEGATIVE_PLACES: readonly MoneyPlaceKind[] = ['advance', 'transit_terminal', 'transit_aggregator', 'transit_encashment'];

/** Комиссия с оборота в копейках: процент числом (1.5 = 1,5 %), округление до копейки один раз на строку. */
export function commissionOf(gross: Money, pct: number): Money {
  return Math.round((gross * pct) / 100);
}

const flowsWhere = (pick: (rule: FlowRule) => unknown): MoneyFlow[] =>
  (Object.keys(MONEY_FLOW_RULE) as MoneyFlow[]).filter((flow) => pick(MONEY_FLOW_RULE[flow]));

/**
 * Множитель ОПиУ вида: `sum(amount_delta * flowPnlSql(flow))` — значение раздела; 0 — вид в ОПиУ не входит.
 * С `section` — множитель только для строк этого раздела. Подключается в чужой запрос.
 */
export function flowPnlSql(flowExpr: SQL | string, section?: PnlSection): SQL {
  const flow = typeof flowExpr === 'string' ? sql.raw(flowExpr) : flowExpr;
  const arms = (Object.keys(MONEY_FLOW_RULE) as MoneyFlow[])
    .map((f) => ({ f, pnl: MONEY_FLOW_RULE[f].pnl }))
    .filter((x): x is { f: MoneyFlow; pnl: { section: PnlSection; sign: 1 | -1 } } => x.pnl !== null && (!section || x.pnl.section === section));
  if (arms.length === 0) return sql`0`;
  const cases = arms.map((x) => sql`when ${sql.raw(`'${x.f}'`)} then ${sql.raw(String(x.pnl.sign))}`);
  return sql`(case ${flow} ${sql.join(cases, sql` `)} else 0 end)`;
}

/** Раздел ДДС вида текстом; null — внутреннее движение. */
export function ddsSectionSql(flowExpr: SQL | string): SQL {
  const flow = typeof flowExpr === 'string' ? sql.raw(flowExpr) : flowExpr;
  const cases = flowsWhere((r) => r.dds).map((f) => sql`when ${sql.raw(`'${f}'`)} then ${sql.raw(`'${MONEY_FLOW_RULE[f].dds}'`)}`);
  return sql`(case ${flow} ${sql.join(cases, sql` `)} else null end)`;
}

/** Разделы ДДС, которые не приход и не уход денег: начальный остаток и корректировка без вида. */
const NOT_EXTERNAL_DDS: readonly (DdsSection | null)[] = [null, 'opening', 'correction'];

/**
 * Вид — настоящий приход или уход денег (отчёт за период, «Уже учтён в ERP»): раздел ДДС есть и это не начальный остаток и не корректировка.
 * Перемещения (`transfer`, `advance_issue`, `advance_return`), комиссия и недостача до решения — `false`. Выводится из `MONEY_FLOW_RULE`.
 */
export function externalFlowSql(flowExpr: SQL | string): SQL {
  const flow = typeof flowExpr === 'string' ? sql.raw(flowExpr) : flowExpr;
  const flows = flowsWhere((r) => !NOT_EXTERNAL_DDS.includes(r.dds)).map((f) => sql.raw(`'${f}'`));
  return sql`(${flow} in (${sql.join(flows, sql`, `)}))`;
}

/** Остаток места на момент: SUM(amount_delta) по движениям до `atExpr` включительно (SQL-фрагмент, алиасы `mv_`). */
export function moneyBalanceSql(placeIdExpr: SQL | string, atExpr: SQL | string): SQL {
  const place = typeof placeIdExpr === 'string' ? sql.raw(placeIdExpr) : placeIdExpr;
  const at = typeof atExpr === 'string' ? sql.raw(atExpr) : atExpr;
  return sql`(select coalesce(sum(mv_m.amount_delta), 0)::bigint from money_movements mv_m where mv_m.place_id = ${place} and mv_m.at <= ${at})`;
}
