// Действующая обещанная дата заказа поставщику (R26, R27) — SQL-фрагменты без зависимостей: их подключает и receiving.
import { type SQL, sql } from 'drizzle-orm';

/** Последняя непустая новая дата переноса (`null` — переносов с датой не было); алиас `pd_`. */
export const shiftedDateSql = (docIdExpr: SQL): SQL<string | null> => sql<string | null>`(SELECT pd_dd.promised_date::text FROM delivery_delays pd_dd
  WHERE pd_dd.document_id = ${docIdExpr} AND pd_dd.promised_date IS NOT NULL ORDER BY pd_dd.created_at DESC, pd_dd.id DESC LIMIT 1)`;

/** Действующая дата: последняя непустая из переносов, без переносов — `documents.delivery_date`. */
export const promisedDateSql = (docIdExpr: SQL): SQL<string | null> => sql<string | null>`COALESCE(${shiftedDateSql(docIdExpr)},
  (SELECT pd_d.delivery_date::text FROM documents pd_d WHERE pd_d.id = ${docIdExpr}))`;
