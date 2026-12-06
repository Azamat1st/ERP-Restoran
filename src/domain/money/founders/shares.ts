// Доли учредителей (R51, В5): учредитель задаёт проценты с какого месяца; установка — новые строки `founder_shares` (только вставка),
// для месяца M действует установка с наибольшими (`from_month ≤ M`, `created_at`), поэтому новые доли не переписывают прошлые месяцы;
// месяц, по которому уже есть подтверждённая выплата, долями не переписывается — новые доли только с месяца после последнего оплаченного.
import { randomUUID } from 'node:crypto';
import { and, desc, eq, lte, max } from 'drizzle-orm';
import { z } from 'zod';
import { founderShares, moneyDocs, users } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { monthSchema, openSharesMonth } from './month';

/** 100 % в базисных пунктах. */
export const SHARE_BP_TOTAL = 10_000;
const PCT_TO_BP = 100;
const pctSchema = z.number().min(0, 'founders.err.sharePct').max(100, 'founders.err.sharePct')
  .refine((v) => Number.isInteger(Math.round(v * PCT_TO_BP)) && Math.abs(v * PCT_TO_BP - Math.round(v * PCT_TO_BP)) < 1e-6, 'founders.err.sharePct');
const setSchema = z.object({
  idempotencyKey: z.uuid('errors.field.invalid'),
  fromMonth: monthSchema,
  shares: z.array(z.object({ userId: z.uuid('errors.field.invalid'), pct: pctSchema })).min(1, 'founders.err.sharesFounders'),
});
export type SetFounderSharesInput = z.input<typeof setSchema>;
export type SetFounderSharesResult = { setId: Id; fromMonth: string; replayed: boolean };
export type FounderShare = { userId: Id; bp: number };
export type FounderShareSet = { setId: Id; fromMonth: string; shares: FounderShare[] };

/** Нынешние активные учредители по имени — круг, между которым делится прибыль без долей и задаются новые доли. */
export const activeFounders = async (tx: Tx): Promise<{ id: Id; name: string }[]> =>
  tx.select({ id: users.id, name: users.fullName }).from(users).where(and(eq(users.role, 'admin'), eq(users.isActive, true))).orderBy(users.fullName, users.id);

/** Последний месяц прибыли, по которому есть подтверждённая выплата учредителю; выплат нет — `null`. Оплаченное не переписывается долями. */
export async function lastPaidProfitMonth(tx: Tx): Promise<string | null> {
  const [row] = await tx.select({ month: max(moneyDocs.profitMonth) }).from(moneyDocs)
    .where(and(eq(moneyDocs.type, 'founder_payout'), eq(moneyDocs.status, 'done')));
  return row?.month ?? null;
}

/** Доли, действующие для месяца `YYYY-MM`; установок с `from_month ≤ month` нет — `null` (поровну, решает читающий). */
export async function founderSharesFor(tx: Tx, month: string): Promise<FounderShareSet | null> {
  const [latest] = await tx.select({ setId: founderShares.setId, fromMonth: founderShares.fromMonth }).from(founderShares)
    .where(lte(founderShares.fromMonth, month)).orderBy(desc(founderShares.fromMonth), desc(founderShares.createdAt), desc(founderShares.setId)).limit(1);
  if (!latest) return null;
  const rows = await tx.select({ userId: founderShares.userId, bp: founderShares.shareBp }).from(founderShares).where(eq(founderShares.setId, latest.setId));
  return { setId: latest.setId, fromMonth: latest.fromMonth, shares: rows };
}

/** Установка, уже записанная этим ключом: тем же автором — повтор, чужим — CONFLICT; ключ свободен — `null`. */
async function byKey(tx: Tx, ctx: Ctx, idempotencyKey: string): Promise<Result<SetFounderSharesResult> | null> {
  const [found] = await tx.select({ setId: founderShares.setId, fromMonth: founderShares.fromMonth, author: founderShares.createdBy })
    .from(founderShares).where(eq(founderShares.idempotencyKey, idempotencyKey)).limit(1);
  if (!found) return null;
  if (found.author !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  return ok<SetFounderSharesResult>({ setId: found.setId, fromMonth: found.fromMonth, replayed: true });
}

/** Новая установка долей: каждый активный учредитель ровно один раз, сумма 100 %. Повтор ключа тем же автором — прежняя установка. */
export async function setFounderShares(ctx: Ctx, input: SetFounderSharesInput): Promise<Result<SetFounderSharesResult>> {
  const parsed = setSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'founder.shares.manage')) return err('FORBIDDEN');
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const found = await byKey(tx, ctx, a.idempotencyKey);
    if (found) return found;
    const founders = (await activeFounders(tx)).map((f) => f.id);
    const given = a.shares.map((s) => s.userId);
    const once = new Set(given).size === given.length && given.length === founders.length && founders.every((id) => given.includes(id));
    if (!once) return err('VALIDATION', 'founders.err.sharesFounders', { fields: { shares: 'founders.err.sharesFounders' } });
    const bps = a.shares.map((s) => ({ userId: s.userId, bp: Math.round(s.pct * PCT_TO_BP) }));
    if (bps.reduce((sum, s) => sum + s.bp, 0) !== SHARE_BP_TOTAL) return err('VALIDATION', 'founders.err.sharesSum', { fields: { shares: 'founders.err.sharesSum' } });
    if (openSharesMonth(a.fromMonth, await lastPaidProfitMonth(tx)) !== a.fromMonth) {
      return err('VALIDATION', 'founders.err.sharesMonthPaid', { fields: { fromMonth: 'founders.err.sharesMonthPaid' } });
    }
    const setId = randomUUID();
    const written = await tx.insert(founderShares).values(bps.map((s) => ({ setId, userId: s.userId, shareBp: s.bp, fromMonth: a.fromMonth,
      createdBy: ctx.actor.userId, createdAt: ctx.now, idempotencyKey: a.idempotencyKey })))
      .onConflictDoNothing({ target: [founderShares.idempotencyKey, founderShares.userId] }).returning({ id: founderShares.id });
    if (written.length === 0) return (await byKey(tx, ctx, a.idempotencyKey)) ?? fail('CONFLICT', 'ledger.idempotencyKeyTaken'); // гонка двух одинаковых отправок
    if (written.length !== bps.length) fail('CONFLICT', 'ledger.idempotencyKeyTaken'); // тот же ключ с другим составом — откат, без смешанной установки
    return ok<SetFounderSharesResult>({ setId, fromMonth: a.fromMonth, replayed: false });
  }));
}
