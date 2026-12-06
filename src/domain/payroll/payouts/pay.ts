// Выдача зарплаты наличными из главной кассы по утверждённой ведомости (M-80), подпись в печатной ведомости (M-81), отмена обратной записью и
// «История выплат» (M-82). Деньги — только документами денежного ядра (`main_cash_issue`, вид `salary_payout`).
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { employees, moneyDocs, payrollPayouts, payrollSheets } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { createMoneyDoc, ensurePlace, transitionMoneyDoc } from '@/domain/money';
import { err, ok, recordEntityEvent, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { isMonth } from '../shared';
import { loadFullRows } from '../sheet/load';
import { ensureSheet, moveSheet } from '../sheet/status';
import { cashDueOf } from './settle';
import type { PayoutRow, PayoutSource } from './types';

const uuid = z.uuid('errors.field.invalid');
const key = z.string().min(8, 'errors.field.invalid').max(80, 'errors.field.invalid');
const REASON_MIN = 3;

const paySchema = z.object({ idempotencyKey: key, locationId: uuid.nullable(), month: z.string().refine(isMonth, 'errors.field.invalid'), employeeIds: z.array(uuid).max(500).optional() });
export type PayCashResult = { payouts: { payoutId: Id; employeeId: Id; amount: number }[]; sheetStatus: string };

/**
 * Выдать зарплату наличными из главной кассы по утверждённой ведомости точки (`locationId` null — «Офис»). Без `employeeIds` — всем, кому осталось выдать.
 * Каждому — свой документ главной кассы и своя запись выплаты (ключ `<ключ>:<сотрудник>`); когда выдано всё — ведомость становится «Выплачено».
 * Повтор ключа тем же автором — прежний результат. Без утверждённой ведомости — CONFLICT `payroll.err.sheetNotApproved`.
 */
export async function payCash(ctx: Ctx, input: z.input<typeof paySchema>): Promise<Result<PayCashResult>> {
  const parsed = paySchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  if (!can(ctx.actor, 'payroll.payout.cash')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const sheet = await ensureSheet(tx, ctx.now, a.locationId, a.month);
    const rows = await loadFullRows(tx, a.month, { locationId: a.locationId });
    const wanted = rows.filter((r) => !a.employeeIds || a.employeeIds.includes(r.employeeId));
    const replays = await tx.select().from(payrollPayouts).where(inArray(payrollPayouts.idempotencyKey, wanted.map((r) => `${a.idempotencyKey}:${r.employeeId}`)));
    if (replays.some((p) => p.authorUserId !== ctx.actor.userId)) fail('CONFLICT', 'ledger.idempotencyKeyTaken');
    if (replays.length > 0) {
      return { ok: true as const, replayed: true, data: { payouts: replays.map((p) => ({ payoutId: p.id, employeeId: p.employeeId, amount: p.amount })), sheetStatus: sheet.status as string } };
    }
    if (sheet.status !== 'approved') fail('CONFLICT', 'payroll.err.sheetNotApproved');
    if (a.employeeIds && a.employeeIds.some((id) => !rows.some((r) => r.employeeId === id))) fail('NOT_FOUND', 'payroll.err.employeeNotFound');
    const from = await ensurePlace(tx, { kind: 'main_cash' }, ctx.now);
    const payouts: PayCashResult['payouts'] = [];
    for (const r of wanted) {
      const amount = cashDueOf(r);
      if (amount <= 0) continue;
      const doc = await createMoneyDoc(tx, ctx, { type: 'main_cash_issue', status: 'draft', flow: 'salary_payout', fromPlaceId: from, amount, locationId: a.locationId,
        legalEntityId: r.employment === 'official' ? r.employerLegalEntityId : null, employeeId: r.employeeId, payrollMonth: a.month, reason: null,
        idempotencyKey: `${a.idempotencyKey}:${r.employeeId}` });
      await transitionMoneyDoc(tx, ctx, { docId: doc.id, to: 'done' });
      const [row] = await tx.insert(payrollPayouts).values({ sheetId: sheet.id, employeeId: r.employeeId, month: a.month, channel: 'cash', amount, source: 'main_cash',
        legalEntityId: r.employment === 'official' ? r.employerLegalEntityId : null, moneyDocId: doc.id, status: 'active', authorUserId: ctx.actor.userId,
        idempotencyKey: `${a.idempotencyKey}:${r.employeeId}`, createdAt: ctx.now }).returning({ id: payrollPayouts.id });
      await recordEntityEvent(tx, ctx, { entity: 'payroll_payout', entityId: row.id, kind: 'created', toStatus: 'active' });
      payouts.push({ payoutId: row.id, employeeId: r.employeeId, amount });
    }
    if (payouts.length === 0) fail('VALIDATION', 'payroll.err.nothingToPay');
    const after = await loadFullRows(tx, a.month, { locationId: a.locationId });
    let sheetStatus = 'approved';
    if (!after.some((r) => cashDueOf(r) > 0)) { await moveSheet(tx, ctx, sheet.id, 'paid', null); sheetStatus = 'paid'; }
    return ok<PayCashResult>({ payouts, sheetStatus });
  }));
}

const cancelSchema = z.object({ payoutId: uuid, reason: z.string().trim().min(REASON_MIN, 'payroll.err.reasonShort').max(500) });

/** Отмена выплаты с причиной: обратные движения документа, запись остаётся «Отменена» (кто, когда, почему). Закрытый месяц — CONFLICT; «Выплачено» возвращается в «Утверждено». */
export async function cancelPayout(ctx: Ctx, input: z.input<typeof cancelSchema>): Promise<Result<{ payoutId: Id; sheetStatus: string }>> {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'payroll.payout.cash')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const [payout] = await tx.select().from(payrollPayouts).where(eq(payrollPayouts.id, parsed.data.payoutId));
    if (!payout || !payout.sheetId) return err('NOT_FOUND', 'payroll.err.payoutNotFound');
    const [sheet] = await tx.select().from(payrollSheets).where(eq(payrollSheets.id, payout.sheetId)).for('update');
    const [locked] = await tx.select().from(payrollPayouts).where(eq(payrollPayouts.id, payout.id)).for('update');
    if (locked.status !== 'active') return err('CONFLICT', 'payroll.err.payoutCancelled');
    if (sheet.status === 'closed') return err('CONFLICT', 'payroll.err.sheetLocked');
    if (locked.moneyDocId) await transitionMoneyDoc(tx, ctx, { docId: locked.moneyDocId, to: 'cancelled', reason: parsed.data.reason });
    await tx.update(payrollPayouts).set({ status: 'cancelled', cancelReason: parsed.data.reason, cancelledByUserId: ctx.actor.userId, cancelledAt: ctx.now }).where(eq(payrollPayouts.id, payout.id));
    await recordEntityEvent(tx, ctx, { entity: 'payroll_payout', entityId: payout.id, kind: 'cancelled', fromStatus: 'active', toStatus: 'cancelled', reason: parsed.data.reason });
    if (sheet.status === 'paid') await moveSheet(tx, ctx, sheet.id, 'approved', parsed.data.reason);
    return ok({ payoutId: payout.id, sheetStatus: sheet.status === 'paid' ? 'approved' : sheet.status });
  }));
}

/** «Подпись получена»: гл. бухгалтер отмечает, что сотрудник расписался в печатной ведомости (M-81). Повтор — без изменений. */
export async function markSignatureReceived(ctx: Ctx, input: { payoutId: Id }): Promise<Result<{ payoutId: Id; signatureReceivedAt: Date }>> {
  const parsed = z.object({ payoutId: uuid }).safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  if (!can(ctx.actor, 'payroll.payout.cash')) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const [payout] = await tx.select().from(payrollPayouts).where(eq(payrollPayouts.id, parsed.data.payoutId)).for('update');
    if (!payout) return err('NOT_FOUND', 'payroll.err.payoutNotFound');
    if (payout.status !== 'active') return err('CONFLICT', 'payroll.err.payoutCancelled');
    if (payout.signatureReceivedAt) return { ok: true as const, replayed: true, data: { payoutId: payout.id, signatureReceivedAt: payout.signatureReceivedAt } };
    await tx.update(payrollPayouts).set({ signatureReceivedAt: ctx.now, signatureByUserId: ctx.actor.userId }).where(eq(payrollPayouts.id, payout.id));
    await recordEntityEvent(tx, ctx, { entity: 'payroll_payout', entityId: payout.id, kind: 'signature_received' });
    return ok({ payoutId: payout.id, signatureReceivedAt: ctx.now });
  }));
}

const listSchema = z.object({ month: z.string().refine(isMonth, 'errors.field.invalid').optional(), employeeId: uuid.optional(), limit: z.number().int().min(1).max(500).default(200) });

/** «История выплат» (M-82): дата, сотрудник, вид, источник, ИП, сумма. Учредитель и гл. бухгалтер — всё; бухгалтер по ИП — только банковские выплаты своих ИП. */
export async function listPayouts(ctx: Ctx, input: z.input<typeof listSchema> = {}): Promise<Result<PayoutRow[]>> {
  const parsed = listSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const role = ctx.actor.role;
  if (role !== 'admin' && role !== 'chief_accountant' && role !== 'ip_accountant') return err('FORBIDDEN');
  const own = ctx.actor.legalEntityIds ?? [];
  if (role === 'ip_accountant' && own.length === 0) return ok([]);
  return withTx(async (tx) => {
    // область бухгалтера по ИП — в самом запросе, до limit: иначе свежие наличные выплаты вытесняют его строки из страницы
    const filters = [parsed.data.month ? eq(payrollPayouts.month, parsed.data.month) : undefined, parsed.data.employeeId ? eq(payrollPayouts.employeeId, parsed.data.employeeId) : undefined,
      role === 'ip_accountant' ? and(eq(payrollPayouts.channel, 'card'), inArray(payrollPayouts.legalEntityId, [...own])) : undefined];
    const rows = await tx.select({ p: payrollPayouts, fullName: employees.fullName, docNumber: moneyDocs.number }).from(payrollPayouts)
      .innerJoin(employees, eq(employees.id, payrollPayouts.employeeId)).leftJoin(moneyDocs, eq(moneyDocs.id, payrollPayouts.moneyDocId))
      .where(and(...filters)).orderBy(desc(payrollPayouts.createdAt)).limit(parsed.data.limit);
    return ok(rows.map((r): PayoutRow => ({ id: r.p.id, createdAt: r.p.createdAt, employeeId: r.p.employeeId, fullName: r.fullName, month: r.p.month, channel: r.p.channel,
      source: r.p.source as PayoutSource, legalEntityId: r.p.legalEntityId, amount: r.p.amount, status: r.p.status, cancelReason: r.p.cancelReason,
      signatureReceivedAt: r.p.signatureReceivedAt, docNumber: r.docNumber })));
  });
}
