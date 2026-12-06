// Общие правила разноса (M-55): ИНН / получатель / слова → вид, статья, точка. Сверху вниз по приоритету; все заданные признаки сразу.
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { bankRules, changeLog } from '@/db/schema';
import { getDb } from '@/db/client';
import { canWorkBank } from './access';
import { idempotentId } from '@/domain/identity/idempotency';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import { IN_FLOWS, RULE_FLOWS } from './types';

export type BankRule = typeof bankRules.$inferSelect;
type Matchable = { direction: 'in' | 'out'; counterpartyInn: string | null; counterpartyName: string | null; purpose: string | null };

const lower = (s: string | null) => (s ?? '').toLowerCase().replace(/ё/g, 'е');
export const flowDirection = (flow: string): 'in' | 'out' => ((IN_FLOWS as readonly string[]).includes(flow) ? 'in' : 'out');

/** Первое подходящее правило по приоритету; правило другого направления не подходит. */
export function matchRule(line: Matchable, rules: readonly BankRule[]): BankRule | null {
  const ordered = [...rules].filter((r) => r.isActive).sort((a, b) => a.priority - b.priority);
  for (const r of ordered) {
    const words = (r.matchWords ?? '').split(',').map(lower).map((w) => w.trim()).filter(Boolean);
    if (!r.matchInn && !r.matchPayee && words.length === 0) continue;
    if (flowDirection(r.flow) !== line.direction) continue;
    if (r.matchInn && r.matchInn.trim() !== (line.counterpartyInn ?? '').trim()) continue;
    if (r.matchPayee && !lower(line.counterpartyName).includes(lower(r.matchPayee).trim())) continue;
    if (words.length > 0 && !words.some((w) => lower(line.purpose).includes(w))) continue;
    return r;
  }
  return null;
}

export async function loadRules(tx: Tx): Promise<BankRule[]> {
  return tx.select().from(bankRules).where(eq(bankRules.isActive, true)).orderBy(asc(bankRules.priority), asc(bankRules.createdAt));
}

const uuid = z.uuid('errors.field.invalid');
const trimmed = z.string().trim().max(200).nullish();
const ruleSchema = z.object({
  idempotencyKey: z.string().min(8, 'errors.field.invalid').max(80, 'errors.field.invalid'), id: uuid.optional(),
  matchInn: z.string().trim().regex(/^\d{10,12}$/, 'errors.field.invalid').nullish(), matchPayee: trimmed, matchWords: trimmed,
  flow: z.enum(RULE_FLOWS, 'errors.field.invalid'), articleId: uuid.nullish(), incomeArticleId: uuid.nullish(), locationId: uuid.nullish(),
  priority: z.number().int().min(1).max(10_000).default(100), isActive: z.boolean().default(true),
});
export type BankRuleInput = z.input<typeof ruleSchema>;

/** Внутренняя вставка правила (и из «сохранить правило» при решении строки): след в `change_log`. */
export async function insertRule(tx: Tx, ctx: Ctx, input: z.output<typeof ruleSchema>): Promise<{ id: string; created: boolean }> {
  if (!input.matchInn && !input.matchPayee && !input.matchWords) fail('VALIDATION', 'bank.err.ruleEmpty');
  if (input.flow === 'expense' && !input.articleId) fail('VALIDATION', 'money.err.articleRequired');
  if (input.flow === 'other_income' && !input.incomeArticleId) fail('VALIDATION', 'bank.err.incomeArticleRequired');
  const id = input.id ?? idempotentId('bank_rule', ctx.actor.userId, input.idempotencyKey);
  const values = { matchInn: input.matchInn ?? null, matchPayee: input.matchPayee?.trim() || null, matchWords: input.matchWords?.trim() || null, flow: input.flow,
    articleId: input.articleId ?? null, incomeArticleId: input.incomeArticleId ?? null, locationId: input.locationId ?? null, priority: input.priority, isActive: input.isActive };
  const [before] = await tx.select().from(bankRules).where(eq(bankRules.id, id)).for('update');
  if (!before) {
    await tx.insert(bankRules).values({ id, ...values, createdBy: ctx.actor.userId, createdAt: ctx.now });
    await tx.insert(changeLog).values({ at: ctx.now, actorUserId: ctx.actor.userId, entity: 'bank_rule', entityId: id, action: 'create', before: null, after: values });
    return { id, created: true };
  }
  if (!input.id) { if (before.createdBy !== ctx.actor.userId) fail('CONFLICT', 'ledger.idempotencyKeyTaken'); return { id, created: false }; }
  await tx.update(bankRules).set(values).where(eq(bankRules.id, id));
  const { id: _i, createdBy: _c, createdAt: _t, ...was } = before;
  await tx.insert(changeLog).values({ at: ctx.now, actorUserId: ctx.actor.userId, entity: 'bank_rule', entityId: id, action: 'update', before: was, after: values });
  return { id, created: false };
}

/** Создать или изменить общее правило разноса; повтор ключа того же автора — тот же результат с `replayed`. */
export async function upsertBankRule(ctx: Ctx, input: BankRuleInput): Promise<Result<{ id: string; replayed: boolean }>> {
  const parsed = ruleSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => { const r = await insertRule(tx, ctx, parsed.data); return ok({ id: r.id, replayed: !r.created && !parsed.data.id }); }));
}

export async function listBankRules(ctx: Ctx): Promise<Result<BankRule[]>> {
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  return ok(await getDb().select().from(bankRules).orderBy(asc(bankRules.priority), asc(bankRules.createdAt)));
}
