// Доходы и расходы (M-35, M-37, M-38): ожидание ежемесячного прочего дохода, дубль расхода, общие расходы по доле выручки месяца.
// Читает `money_movements` по правилу видов; пишет только тревоги (владелец причины — этот модуль).
import { sql } from 'drizzle-orm';
import { alertActionLabelKey, autoClose, raise, registerAlertType, type AlertFieldDef } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { fail } from '@/domain/ledger/failure';
import { err, localDateIn, ok, registerJob, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Money, Result, SysCtx } from '@/domain/platform/types';
import { transitionMoneyDoc } from './docs';
import { flowPnlSql } from './flow';
import { moneyScope } from './scope';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DUPLICATE_DAYS = 1;

export type Share = { locationId: Id; revenue: Money; share: Money };

/**
 * Делит общую сумму по выручке точек: доля = floor(сумма × выручка / итог выручки), остаток копеек — точке с наибольшей выручкой
 * (M.3.5). Сумма долей равна сумме до копейки. Точки без выручки долю не получают; без выручки вообще — пусто.
 */
export function allocateByRevenue(total: Money, revenues: { locationId: Id; revenue: Money }[]): Share[] {
  const paying = revenues.filter((r) => r.revenue > 0);
  const sum = paying.reduce((acc, r) => acc + BigInt(r.revenue), 0n);
  if (sum === 0n || total === 0) return [];
  const shares = paying.map((r) => ({ ...r, share: Number((BigInt(total) * BigInt(r.revenue)) / sum) }));
  const rest = total - shares.reduce((acc, s) => acc + s.share, 0);
  const top = shares.reduce((best, s) => (s.revenue > best.revenue ? s : best), shares[0]);
  return shares.map((s) => (s === top ? { ...s, share: s.share + rest } : s));
}

const monthDay = (tz: string) => sql`coalesce(m.business_date, (m.at AT TIME ZONE ${tz})::date)`;
const LIVE = sql`m.reverses_id IS NULL AND NOT EXISTS (SELECT 1 FROM money_movements mr WHERE mr.reverses_id = m.id)`;

export type GeneralExpenseShares = { month: string; total: Money; allocated: Share[]; unallocated: Money };

/** «Общие по точкам» (M-38): расходы по статьям «общий» за месяц, разнесённые по выручке точек того же месяца. Только сеть. */
export async function getGeneralExpenseShares(ctx: Ctx, input: { month: string }): Promise<Result<GeneralExpenseShares>> {
  const scope = moneyScope(ctx.actor);
  if (!scope || !('all' in scope)) return err('FORBIDDEN');
  if (!MONTH_RE.test(input.month)) return err('VALIDATION', 'errors.validation', { fields: { month: 'errors.field.invalid' } });
  const { timezone } = await getSettings();
  return withTx(async (tx) => {
    const day = monthDay(timezone);
    const inMonth = sql`to_char(${day}, 'YYYY-MM') = ${input.month}`;
    const expense = await tx.execute<{ total: string }>(sql`SELECT coalesce(sum(-m.amount_delta), 0)::bigint AS total FROM money_movements m
      JOIN expense_articles a ON a.id = m.article_id WHERE m.flow = 'expense' AND a.is_general AND ${LIVE} AND ${inMonth}`);
    const revenue = await tx.execute<{ location_id: string; revenue: string }>(sql`SELECT m.location_id::text AS location_id,
        sum(${flowPnlSql(sql`m.flow`, 'revenue')} * m.amount_delta)::bigint AS revenue FROM money_movements m
      WHERE ${flowPnlSql(sql`m.flow`, 'revenue')} <> 0 AND m.location_id IS NOT NULL AND ${inMonth} GROUP BY m.location_id`);
    const total = Number(expense.rows[0]?.total ?? 0);
    const allocated = allocateByRevenue(total, revenue.rows.map((r) => ({ locationId: r.location_id, revenue: Number(r.revenue) })));
    return ok({ month: input.month, total, allocated, unallocated: allocated.length === 0 ? total : 0 });
  });
}

const field = (key: string, format: AlertFieldDef['format'], moneyKind?: AlertFieldDef['moneyKind']): AlertFieldDef =>
  ({ key, labelKey: `incomes.alert.field.${key}`, format, ...(moneyKind ? { moneyKind } : {}) });
const money = (key: string) => field(key, 'money', 'finance');

/**
 * Дубль расхода (M-37): те же сумма, статья и точка с разницей в день, но из другого источника. Зовётся из `postMoneyMovements`
 * для новых строк вида `expense`; одна тревога на пару, ключ — по меньшему и большему id.
 */
export async function checkExpenseDuplicate(tx: Tx, sys: SysCtx, args: { movementIds: number[] }): Promise<void> {
  if (args.movementIds.length === 0) return;
  const ids = sql.join(args.movementIds.map((id) => sql`${id}`), sql`, `);
  const pairs = await tx.execute<{ a: string; b: string; amount: string; date: string; article: string | null; location: string | null; location_id: string | null;
    source_a: string; source_b: string }>(sql`
    SELECT m.id::text AS a, o.id::text AS b, (-m.amount_delta)::text AS amount, m.business_date::text AS date, ar.name AS article, l.name AS location,
      m.location_id::text AS location_id, m.source_kind || ':' || coalesce(dm.number::text, '') AS source_a, o.source_kind || ':' || coalesce(dq.number::text, '') AS source_b
    FROM money_movements m
    JOIN money_movements o ON o.id <> m.id AND o.flow = 'expense' AND o.amount_delta = m.amount_delta AND o.article_id IS NOT DISTINCT FROM m.article_id
      AND o.location_id IS NOT DISTINCT FROM m.location_id AND o.reverses_id IS NULL AND NOT EXISTS (SELECT 1 FROM money_movements r WHERE r.reverses_id = o.id)
      AND (o.source_kind, o.source_id) <> (m.source_kind, m.source_id) AND o.business_date IS NOT NULL
      AND abs(o.business_date - m.business_date) <= ${DUPLICATE_DAYS}
    LEFT JOIN money_docs dm ON m.source_kind = 'doc' AND dm.id = m.source_id LEFT JOIN money_docs dq ON o.source_kind = 'doc' AND dq.id = o.source_id
    LEFT JOIN expense_articles ar ON ar.id = m.article_id LEFT JOIN locations l ON l.id = m.location_id
    WHERE m.id IN (${ids}) AND m.flow = 'expense' AND m.reverses_id IS NULL AND m.business_date IS NOT NULL`);
  for (const p of pairs.rows) {
    const [first, second] = Number(p.a) > Number(p.b) ? [p.b, p.a] : [p.a, p.b];
    await raise(tx, { type: 'expense_duplicate', dedupeKey: `expense_duplicate:${first}:${second}`, at: sys.now, locationId: p.location_id,
      data: { article: p.article, location: p.location, date: p.date, amount: Number(p.amount), firstId: first, secondId: second,
        secondSource: sourceLabel(Number(p.a) > Number(p.b) ? p.source_a : p.source_b) } });
  }
}

const SOURCE_LABELS: Record<string, string> = { shift: 'Смена', doc: 'Документ', bank_line: 'Выписка', payout: 'Выплата' };
/** «kind:номер» → читаемая подпись второй записи: «Документ № 12», «Смена». */
function sourceLabel(raw: string): string {
  const [kind, number] = raw.split(':');
  return `${SOURCE_LABELS[kind] ?? kind}${number ? ` № ${number}` : ''}`;
}

/** Отмена второй записи — через её владельца: денежный документ отменяется, остальное правится там, где создано (смена — ревизией). */
async function cancelSecond(tx: Tx, ctx: Ctx, alert: { data: Record<string, unknown> }, comment: string | null): Promise<void> {
  const second = Number(alert.data.secondId);
  const [source] = Number.isInteger(second) ? (await tx.execute<{ source_kind: string; source_id: string }>(sql`SELECT source_kind, source_id::text FROM money_movements WHERE id = ${second}`)).rows : [];
  if (!source || source.source_kind !== 'doc') fail('CONFLICT', 'incomes.err.cancelByOwner');
  await transitionMoneyDoc(tx, ctx, { docId: source.source_id, to: 'cancelled', reason: comment?.trim() || 'Дубль расхода: отмена по тревоге' });
}

const expectedKey = (articleId: Id, month: string) => `other_income_missing:${articleId}:${month}`;
const prevMonth = (today: string): string => {
  const [y, m] = today.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

/**
 * Ожидание ежемесячного прочего дохода (M-35): за закончившийся месяц сумма по статье (наличные и выписка вместе) равна ожидаемой с допуском из настроек (по умолчанию ±10%).
 * Нет прихода или сумма вне допуска — тревога; пришло позже — тревога закрывается сама. Возвращает число поднятых тревог.
 */
export async function checkOtherIncome(tx: Tx, sys: SysCtx, args: { month?: string } = {}): Promise<number> {
  const { timezone, thresholds } = await getSettings();
  const month = args.month ?? prevMonth(localDateIn(sys.now, timezone));
  const rows = await tx.execute<{ id: string; name: string; location_id: string | null; expected: string; received: string; created_at: Date; has_schedule: boolean }>(sql`
    SELECT ia.created_at, (ia.contract_from IS NOT NULL OR ia.day_of_month IS NOT NULL) AS has_schedule, ia.id::text AS id, ia.name, ia.location_id::text AS location_id, ia.expected_amount::text AS expected,
      coalesce((SELECT sum(m.amount_delta) FROM money_movements m WHERE m.article_id = ia.id AND m.flow = 'other_income' AND ${LIVE}
        AND to_char(${monthDay(timezone)}, 'YYYY-MM') = ${month}), 0)::text AS received
    FROM income_articles ia WHERE ia.is_active AND ia.recurrence = 'monthly' AND ia.expected_amount > 0`);
  let raised = 0;
  for (const r of rows.rows) {
    // статья заведена после проверяемого месяца и без договора или дня платежа — за тот месяц её ещё не было
    if (!r.has_schedule && localDateIn(new Date(r.created_at), timezone).slice(0, 7) > month) continue;
    const expected = Number(r.expected);
    const received = Number(r.received);
    const within = received > 0 && Math.abs(received - expected) * 100 <= expected * thresholds.otherIncomeTolerancePct;
    if (within) { await autoClose(tx, { dedupeKey: expectedKey(r.id, month), reasonKey: 'incomes.alert.arrived', at: sys.now }); continue; }
    const res = await raise(tx, { type: 'other_income_missing', dedupeKey: expectedKey(r.id, month), at: sys.now, locationId: r.location_id,
      data: { article: r.name, month, expected, received, diff: received - expected } });
    if (res.created) raised += 1;
  }
  return raised;
}

export function registerIncomeExpense(): void {
  registerAlertType({ type: 'expense_duplicate',
    actions: [{ id: 'duplicate', labelKey: alertActionLabelKey('duplicate') }, { id: 'different', labelKey: alertActionLabelKey('different') }],
    fields: [field('article', 'text'), field('location', 'text'), field('date', 'text'), money('amount'), field('firstId', 'text'), field('secondId', 'text'), field('secondSource', 'text')],
    onAction: async (tx, ctx, alert, actionId, input) => { if (actionId === 'duplicate') await cancelSecond(tx, ctx, alert, input.comment); } });
  registerAlertType({ type: 'other_income_missing',
    actions: [{ id: 'accepted', labelKey: alertActionLabelKey('accepted') }, { id: 'ask', labelKey: alertActionLabelKey('ask'), isAsk: true }],
    fields: [field('article', 'text'), field('month', 'text'), money('expected'), money('received'), money('diff')] });
  registerJob('money.otherIncomeCheck', 60 * 60 * 1000, (sys) => withTx((tx) => checkOtherIncome(tx, sys)));
}
