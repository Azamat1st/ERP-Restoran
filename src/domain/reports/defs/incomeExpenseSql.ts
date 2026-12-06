// Общие куски отчётов «Доходы», «Расходы», «Аренда» (M.3.11): читают `money_movements` по правилу видов `MONEY_FLOW_RULE`,
// без своих списков видов. Подключаются в чужой запрос, внутренние алиасы — `m`, `l`, `le`.
import { type SQL, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { getSettings, translator } from '@/domain/catalog';
import { flowPnlSql } from '@/domain/money/flow';
import type { QueryArgs, Row } from '../types';
import { num, str } from '../queries/sql';
import { locationConditions } from './locationScope';

type Period = { from?: string | null; to?: string | null };
const periodOf = (v: unknown): Period => (v && typeof v === 'object' ? (v as Period) : {});

/** Имя системной статьи в строках отчёта — по словарю локали читающего (`money.refs.systemName.<code>`), как на экранах справочников; несистемная — имя из базы. Экран и выгрузка берут строки из одного `page`. */
export async function localizeArticleRows(rows: Row[], args: QueryArgs): Promise<Row[]> {
  const t = await translator(args.ctx.actor.locale);
  return rows.map(({ articleCode, ...row }) => (articleCode ? { ...row, article: t(`money.refs.systemName.${articleCode}`) } : row));
}

/** Строка не обращена и сама не обратная: ревизия документа не удваивает суммы. */
export const LIVE_ROW = sql`m.reverses_id IS NULL AND NOT EXISTS (SELECT 1 FROM money_movements mr WHERE mr.reverses_id = m.id)`;

/** День строки: деловая дата, а без неё — день записи в поясе бизнеса. */
export const rowDateSql = (timezone: string): SQL => sql`coalesce(m.business_date, (m.at AT TIME ZONE ${timezone})::date)`;

/** Условия: период, точка (область и фильтр), ИП области. Пустая область по ИП — ноль строк. */
export function rowConditions(args: QueryArgs, timezone: string): SQL[] {
  const { from, to } = periodOf(args.filters.period);
  const day = rowDateSql(timezone);
  const conditions: SQL[] = [...locationConditions(args, sql`m.location_id`)];
  if (str(from)) conditions.push(sql`${day} >= ${from}::date`);
  if (str(to)) conditions.push(sql`${day} <= ${to}::date`);
  const entities = args.scope?.legalEntityIds;
  if (entities) conditions.push(entities.length > 0 ? sql`m.legal_entity_id IN (${sql.join(entities.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`FALSE`);
  return conditions;
}

/** Значение раздела ОПиУ строки: положительное для расхода, дохода и выручки (возврат — отрицательное). */
export const pnlValueSql = (section: 'expense' | 'revenue' | 'other_income'): SQL => sql`(${flowPnlSql(sql`m.flow`, section)} * m.amount_delta)`;
export const inSectionSql = (section: 'expense' | 'revenue' | 'other_income'): SQL => sql`${flowPnlSql(sql`m.flow`, section)} <> 0`;

/** Итоговая сумма отчёта: тот же `base`, что у экрана, — одна сумма на экран и выгрузку. */
export async function sumTotals(base: SQL): Promise<Row> {
  const result = await getDb().execute<{ s: string | null }>(sql`SELECT coalesce(sum(q.amount), 0) AS s FROM (${base}) q`);
  return { amount: num(result.rows[0]?.s) ?? 0 };
}

export const timezoneOf = async (): Promise<string> => (await getSettings()).timezone;
