// Вторая сторона передачи: подтверждает своим входом (движения пишутся здесь) или отказывает с причиной. Повтор — CONFLICT, не второе движение.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { cashAudits, cashTransfers, locations } from '@/db/schema';
import { raise } from '@/domain/alerts';
import { getSettings } from '@/domain/catalog';
import { can } from '@/domain/identity/permissions';
import { catchFailure } from '@/domain/ledger/failure';
import { confirmMoneyDoc, requireApproval, transitionMoneyDoc } from '@/domain/money';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Money, Result } from '@/domain/platform/types';
import { closeHeldIfCleared } from './held';
import { kopecks, lockTill, lockTransfer, reasonText, uuid, type DocRow, type TransferKind, type TransferRow } from './shared';

const confirmSchema = z.object({ docId: uuid, countedByReceiver: kopecks.nullish() });
const rejectSchema = z.object({ docId: uuid, reason: reasonText });

const canAct = (ctx: Ctx, doc: DocRow, kind: TransferKind): boolean => {
  if (kind === 'pickup') return can(ctx.actor, 'cash.pickup.confirm', { locationId: doc.locationId ?? undefined });
  if (kind === 'handover') return can(ctx.actor, 'cash.handover.accept');
  // Пересчёт главной кассы подтверждают только гл. бухгалтер и учредитель. `cash.confirm` отдан и менеджеру кассы, а пересчёт — над его кассой,
  // поэтому берём `cash.handover.accept` (CHIEF: гл. бухгалтер + учредитель, та же сторона главной кассы). Новый ключ — закрытый список таска 02.
  return can(ctx.actor, 'cash.handover.accept');
};

export type ConfirmResult = { docId: Id; status: string; shortage: Money };

async function afterHandover(tx: Parameters<Parameters<typeof withTx>[0]>[0], ctx: Ctx, doc: DocRow, row: TransferRow, counted: Money): Promise<Money> {
  const shortage = Math.max(doc.amount - counted, 0);
  await tx.update(cashTransfers).set({ countedByReceiver: counted, diff: counted - doc.amount, ...(shortage > 0 ? { shortageAmount: shortage, shortageStatus: 'pending' as const } : {}) })
    .where(eq(cashTransfers.id, row.id));
  if (counted === doc.amount) return 0;
  if (shortage > 0) await requireApproval(tx, ctx, { subject: 'transfer_shortage', subjectId: row.id, amount: shortage, founderMin: Number.MAX_SAFE_INTEGER, steps: ['approve'] });
  await raise(tx, { type: 'cash_discrepancy', dedupeKey: `cash_discrepancy:transfer:${doc.id}`, at: ctx.now,
    data: { transferId: row.id, location: '—', date: ctx.now.toISOString().slice(0, 10), amount: Math.abs(counted - doc.amount), comment: `№ ${doc.number}`, shortage: shortage > 0 } });
  return shortage;
}

/** Расхождение снятия: тревога только после подтверждения или отказа — до этого точка (подтверждающая сторона) не должна узнать сумму. */
async function raisePickupDiff(tx: Parameters<Parameters<typeof withTx>[0]>[0], ctx: Ctx, doc: DocRow, row: TransferRow): Promise<void> {
  const diff = row.diff ?? 0;
  if (diff === 0 || !doc.locationId) return;
  const [point] = await tx.select({ name: locations.name }).from(locations).where(eq(locations.id, doc.locationId));
  await raise(tx, { type: 'cash_discrepancy', dedupeKey: `cash_discrepancy:transfer:${doc.id}`, at: ctx.now, locationId: doc.locationId,
    data: { transferId: row.id, location: point?.name ?? '—', date: ctx.now.toISOString().slice(0, 10), amount: Math.abs(diff), comment: `№ ${doc.number}` } });
}

async function afterRecount(tx: Parameters<Parameters<typeof withTx>[0]>[0], ctx: Ctx, doc: DocRow, row: TransferRow): Promise<void> {
  const diff = row.diff ?? 0;
  await tx.insert(cashAudits).values({ moneyDocId: doc.id, placeId: doc.toPlaceId as Id, counted: row.countedBySender ?? doc.amount, book: row.expectedBook ?? 0, diff,
    witnessUserId: ctx.actor.userId, at: ctx.now });
  const settings = await getSettings();
  if (Math.abs(diff) > settings.thresholds.cashDiscrepancyCommentMax) {
    await raise(tx, { type: 'cash_discrepancy', dedupeKey: `cash_discrepancy:transfer:${doc.id}`, at: ctx.now,
      data: { transferId: row.id, location: '—', date: ctx.now.toISOString().slice(0, 10), amount: Math.abs(diff), comment: `№ ${doc.number}` } });
  }
}

/** Подтверждение. У акта приёма гл. бухгалтер вводит свой пересчёт слепо (`countedByReceiver`); недостача уходит учредителю. */
export async function confirmCashTransfer(ctx: Ctx, input: z.input<typeof confirmSchema>): Promise<Result<ConfirmResult>> {
  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const { doc, row } = await lockTransfer(tx, a.docId);
    if (!canAct(ctx, doc, row.kind)) return err('FORBIDDEN');
    if (doc.status !== 'awaiting_counterparty') return err('CONFLICT', 'money.err.docTransition');
    if (row.kind === 'handover' && a.countedByReceiver == null) return err('VALIDATION', 'transfers.err.countRequired');
    if (row.kind === 'pickup' && doc.locationId) await lockTill(tx, doc.locationId, ctx.now); // порядок: документ → касса
    const done = await confirmMoneyDoc(tx, ctx, { docId: doc.id, allowOverdraft: row.kind === 'pickup' });
    let shortage = 0;
    if (row.kind === 'handover') {
      shortage = await afterHandover(tx, ctx, doc, row, a.countedByReceiver as Money);
      await closeHeldIfCleared(tx, doc.authorUserId, ctx.now); // акт приёма закрывает тревогу сразу, не дожидаясь часовой проверки
    }
    if (row.kind === 'recount') await afterRecount(tx, ctx, doc, row);
    if (row.kind === 'pickup') await raisePickupDiff(tx, ctx, doc, row);
    return ok({ docId: doc.id, status: done.status, shortage });
  }));
}

/** Отказ второй стороны с причиной: движений нет, документ закрыт. */
export async function rejectCashTransfer(ctx: Ctx, input: z.input<typeof rejectSchema>): Promise<Result<{ docId: Id }>> {
  const parsed = rejectSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    const { doc, row } = await lockTransfer(tx, a.docId);
    if (!canAct(ctx, doc, row.kind)) return err('FORBIDDEN');
    if (doc.status !== 'awaiting_counterparty') return err('CONFLICT', 'money.err.docTransition');
    await transitionMoneyDoc(tx, ctx, { docId: doc.id, to: 'rejected', reason: a.reason });
    if (row.kind === 'pickup') await raisePickupDiff(tx, ctx, doc, row);
    return ok({ docId: doc.id });
  }));
}
