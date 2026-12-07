// «Уже учтён в ERP» (R47, общее решение 9): строку выписки уже ввели в ERP вручную до выписки — это живое движение того же счёта
// не из выписки (денежный документ, выплата, возврат подотчёта на счёт), с той же суммой и датой ±3 дня, ещё не занятое другой строкой.
import { sql, type SQL } from 'drizzle-orm';
import { getSettings } from '@/domain/catalog';
import { externalFlowSql, MONEY_FLOW_RULE, type MoneyFlow, type MoneyScope } from '@/domain/money';
import { localDaySql } from '@/domain/platform/businessDaySql';
import type { Tx } from '@/domain/platform';
import type { Id } from '@/domain/platform/types';

/** Насколько дата движения может отстоять от даты строки выписки (как пара своих счетов). */
export const RECORDED_MATCH_DAYS = 3;
/** Сколько похожих движений показывается и запоминается у строки. */
export const RECORDED_MAX_CANDIDATES = 3;
/** Пространство advisory-блокировки «движение занимается строкой»: две строки не забирают одно движение одновременно. */
const RECORDED_LOCK_NAMESPACE = 7007;
/** Источник «Задач»: строка «Уже учтён в ERP», чьё движение потом обратили (документ отменён или исправлен) — её надо вернуть к разбору. */
export const RECORDED_REVERSED_SOURCE = 'bank.recorded_reversed';
/**
 * Перемещения через счёт — у них сторона счёта настоящая операция банка: перевод, выдача подотчёта со счёта, возврат подотчёта на счёт
 * (стык C ↔ D). `externalFlowSql` их не считает (в приход и уход они не входят), а выписка их несёт. Выводится из `MONEY_FLOW_RULE`:
 * парный вид, который пишет на счёт.
 */
const ACCOUNT_TRANSFER_FLOWS: readonly MoneyFlow[] = (Object.keys(MONEY_FLOW_RULE) as MoneyFlow[])
  .filter((flow) => MONEY_FLOW_RULE[flow].balanced && MONEY_FLOW_RULE[flow].places.includes('bank_account'));

/** Откуда движение: денежный документ, выплата сотруднику или другое (смена и т. п.) — у каждого своя подпись. */
export type RecordedSource = { kind: 'doc'; docType: string; number: number } | { kind: 'payout'; employee: string | null } | { kind: 'other' };
/**
 * Похожее движение: что, когда, сколько и откуда — чтобы «Уже учтён в ERP» было осознанным. `text` — контрагент, получатель или причина.
 * `reversed` — движение обращено (документ отменён или исправлен): у подсказки всегда `false`, у «с чем совпала» — повод вернуть строку к разбору.
 */
export type RecordedCandidate = {
  movementId: number; date: string; amount: number; flow: MoneyFlow; source: RecordedSource; text: string | null;
  article: { name: string; systemCode: string | null } | null; reversed: boolean;
};

type Db = Pick<Tx, 'execute'>;
type Row = { line_id: string; movement_id: string; date: string; amount: string; flow: MoneyFlow; source_kind: string; doc_type: string | null; doc_number: number | null;
  text: string | null; article_name: string | null; article_code: string | null; employee: string | null; reversed: boolean };

/** Движение обращено: есть обратная запись (документ отменён или исправлен). Алиас `rc_r` — фрагмент живёт внутри чужого запроса. */
const reversedSql = (movementIdExpr: SQL): SQL => sql`exists (select 1 from money_movements rc_r where rc_r.reverses_id = ${movementIdExpr})`;

/** Описание движения `rc_m` (алиасы `rc_`: фрагмент живёт внутри чужого запроса). */
const describeSql = (timezone: string): SQL => sql`
  rc_m.id::text as movement_id, coalesce(rc_m.business_date, ${localDaySql(sql`rc_m.at`, timezone)})::text as date, abs(rc_m.amount_delta)::text as amount,
  rc_m.flow, rc_m.source_kind, rc_d.type as doc_type, rc_d.number as doc_number,
  coalesce(nullif(rc_d.counterparty, ''), rc_cu.full_name, nullif(rc_d.reason, ''), rc_au.full_name) as text,
  coalesce(rc_ea.name, rc_ia.name) as article_name, coalesce(rc_ea.system_code, rc_ia.system_code) as article_code, rc_e.full_name as employee,
  ${reversedSql(sql`rc_m.id`)} as reversed`;
const joinsSql = sql`
  left join money_docs rc_d on rc_m.source_kind = 'doc' and rc_d.id = rc_m.source_id
  left join users rc_cu on rc_cu.id = rc_d.counterparty_user_id
  left join users rc_au on rc_au.id = rc_d.author_user_id
  left join expense_articles rc_ea on rc_m.flow <> 'other_income' and rc_ea.id = rc_m.article_id
  left join income_articles rc_ia on rc_m.flow = 'other_income' and rc_ia.id = rc_m.article_id
  left join employees rc_e on rc_e.id = rc_m.employee_id`;

function sourceOf(r: Row): RecordedSource {
  if (r.source_kind === 'doc' && r.doc_type) return { kind: 'doc', docType: r.doc_type, number: Number(r.doc_number) };
  return r.source_kind === 'payout' ? { kind: 'payout', employee: r.employee } : { kind: 'other' };
}

function toCandidate(r: Row): RecordedCandidate {
  const source = sourceOf(r);
  return { movementId: Number(r.movement_id), date: r.date, amount: Number(r.amount), flow: r.flow, source, text: r.text,
    article: r.article_name ? { name: r.article_name, systemCode: r.article_code } : null, reversed: Boolean(r.reversed) };
}

/**
 * Похожие движения каждой строки одним запросом (`LATERAL`): место `bank_account` счёта строки, источник не строка выписки, движение живое
 * (не обращено и не обратное), сумма та же со знаком строки, настоящий приход или уход или перемещение через счёт, день ±3, не занято
 * последним решением другой строки. Ближайшие по дате, до трёх.
 */
export async function recordedCandidatesByLine(db: Db, lineIds: readonly Id[]): Promise<Map<Id, RecordedCandidate[]>> {
  const byLine = new Map<Id, RecordedCandidate[]>();
  if (lineIds.length === 0) return byLine;
  const { timezone } = await getSettings();
  const day = sql`coalesce(rc_m.business_date, ${localDaySql(sql`rc_m.at`, timezone)})`;
  const transfers = sql.join(ACCOUNT_TRANSFER_FLOWS.map((f) => sql`${f}`), sql`, `);
  const { rows } = await db.execute(sql`
    select rc_l.id::text as line_id, rc_c.* from bank_lines rc_l
    cross join lateral (
      select ${describeSql(timezone)}
      from money_movements rc_m
      join money_places rc_p on rc_p.id = rc_m.place_id
      ${joinsSql}
      where rc_p.kind = 'bank_account' and rc_p.ref_id = rc_l.bank_account_id
        and rc_m.source_kind <> 'bank_line'
        and rc_m.reverses_id is null and not ${reversedSql(sql`rc_m.id`)}
        and rc_m.amount_delta = (case when rc_l.direction = 'out' then -rc_l.amount else rc_l.amount end)
        and (${externalFlowSql(sql`rc_m.flow`)} or rc_m.flow in (${transfers}))
        and abs(${day} - rc_l.date::date) <= ${RECORDED_MATCH_DAYS}
        and not exists (select 1 from bank_line_decisions rc_t where rc_t.line_id <> rc_l.id and rc_t.links->>'recordedMovementId' = rc_m.id::text
          and rc_t.id = (select max(rc_t2.id) from bank_line_decisions rc_t2 where rc_t2.line_id = rc_t.line_id))
      order by abs(${day} - rc_l.date::date), rc_m.id
      limit ${RECORDED_MAX_CANDIDATES}
    ) rc_c
    where rc_l.id in (${sql.join(lineIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  for (const r of rows as Row[]) byLine.set(r.line_id, [...(byLine.get(r.line_id) ?? []), toCandidate(r)]);
  return byLine;
}

/** Внутренняя: похожие движения одной строки (то же правило, что подсказка на экране). */
export async function findRecordedCandidates(tx: Tx, line: { id: Id }): Promise<RecordedCandidate[]> {
  return (await recordedCandidatesByLine(tx, [line.id])).get(line.id) ?? [];
}

/** Описание движений по id — «с чем совпала» у строки «Исключено · Уже учтён в ERP». */
export async function describeMovements(db: Db, movementIds: readonly number[]): Promise<Map<number, RecordedCandidate>> {
  const found = new Map<number, RecordedCandidate>();
  const ids = movementIds.filter((id) => Number.isSafeInteger(id) && id > 0);
  if (ids.length === 0) return found;
  const { timezone } = await getSettings();
  const { rows } = await db.execute(sql`select ''::text as line_id, ${describeSql(timezone)} from money_movements rc_m ${joinsSql}
    where rc_m.id in (${sql.join(ids.map((id) => sql`${id}::bigint`), sql`, `)})`);
  for (const r of rows as Row[]) found.set(Number(r.movement_id), toCandidate(r));
  return found;
}

/** Блокирует движение на время решения: проверка «не занято» и запись решения идут без гонки двух строк. Порядок: строка FOR UPDATE → движение. */
export async function lockRecordedMovement(tx: Tx, movementId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${RECORDED_LOCK_NAMESPACE}, hashtext(${String(movementId)}))`);
}

/**
 * Что из описания видно актору: область `{all}` (учредитель, гл. бухгалтер) — всё; остальным (бух. по ИП) — вид, номер, дата, сумма и статья,
 * без контрагента, причины, автора и получателя выплаты: карточку денежного документа они не открывают (риск 3 ревью таска 18).
 */
export function candidateFor(scope: MoneyScope | null, c: RecordedCandidate): RecordedCandidate {
  if (scope && 'all' in scope) return c;
  return { ...c, text: null, source: c.source.kind === 'payout' ? { kind: 'payout', employee: null } : c.source };
}
